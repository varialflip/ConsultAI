"""
documents.py — Documents photographiés joints à un brouillon.
=========================================================================

Un document, pas une photo
--------------------------
L'unité de travail est le DOCUMENT, jamais la page. Une liste de médicaments
photographiée est un document d'une page ; un rapport d'imagerie de cinq pages
est UN document de cinq pages. C'est l'unité que l'onglet d'aperçu affiche, et
celle que la note reçoit quand les pages lui sont jointes.

D'où l'assemblage : plusieurs photos prises à la suite sont réunies en un PDF
multipage AVANT l'envoi. Le modèle reçoit alors un document cohérent (ordre des
pages, en-tête, tableau qui continue), et non cinq images indépendantes dont il
doit deviner qu'elles vont ensemble.

POURQUOI DU PYTHON PUR POUR LE PDF
----------------------------------
Une page PDF contenant un JPEG est un objet ``/Subtype /Image`` avec
``/Filter /DCTDecode`` : les octets de la photo y entrent tels quels, sans
ré-encodage ni perte. Le fichier produit tient en une soixantaine de lignes et
n'ajoute AUCUNE dépendance à une image qui doit rester légère (ni Pillow, ni
reportlab). Les dimensions sont lues dans l'en-tête SOF du JPEG.

Le PDF n'est pas un format de travail interne : c'est le format d'entrée du
modèle. Les JPEG d'origine y restent embarqués tels quels, ce qui permet d'en
tirer les vignettes d'aperçu sans ré-encodage ni second fichier sur disque.

ORGANISATION SUR DISQUE
-----------------------
    DOCUMENTS_DIR/<consultation_id>/<uuid>.<ext>

Un document disparaît avec le brouillon, comme l'audio : un seul geste doit
suffire à ne rien laisser derrière.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import struct
import subprocess
import tempfile
import uuid
from typing import List, Optional, Sequence, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import Consultation, Document, utcnow

logger = logging.getLogger(__name__)

#: Types acceptés. Le SVG est exclu à dessein : servi en ligne, il exécute du
#: script — un document patient n'a aucune raison d'en être un.
_EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}

_IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp")

#: Types qu'on accepte de SERVIR en ligne (liste blanche, voir main.py).
SUPPORTED_MIME = tuple(_EXTENSIONS)

#: En deçà de cette taille (côté long), une page photographiée est signalée
#: « basse résolution » dans l'aperçu. C'est un fait mesuré sur l'image, pas
#: un jugement de lisibilité : le clinicien regarde la vignette et tranche.
#: Les pages produites par le navigateur font 3072 px ; 1600 px en fait la
#: moitié, seuil où les petits caractères d'une posologie deviennent fragiles.
PREVIEW_MIN_LONG_SIDE = 1600

#: Largeur cible d'une vignette d'aperçu (px). Une page fait ~2313 px de large.
PREVIEW_THUMB_WIDTH = 420


def _extension(mime_type: str) -> str:
    base = (mime_type or "").split(";")[0].strip().lower()
    return _EXTENSIONS.get(base, ".bin")


def _directory(consultation_id: int) -> str:
    path = os.path.join(settings.documents_dir, str(consultation_id))
    os.makedirs(path, exist_ok=True)
    return path


def absolute_path(document: Document) -> str:
    return os.path.join(settings.documents_dir, document.filename)


def normalize_mime(raw: str, data: bytes) -> Optional[str]:
    """
    Type MIME RÉEL du fichier, déduit de ses octets.

    Le ``Content-Type`` annoncé par le navigateur n'est qu'une déclaration :
    c'est le contenu qui décide de ce qu'on accepte et de ce qu'on sert
    ensuite. Un fichier inconnu renvoie ``None`` — refusé, jamais rangé en
    « .bin ».
    """
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) > 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:5] == b"%PDF-":
        return "application/pdf"
    # Aucun repli sur le type DÉCLARÉ : un fichier dont les octets ne sont pas
    # reconnus est refusé, quelle que soit l'étiquette que le navigateur lui a
    # collée. C'est le contenu qui décide de ce qu'on accepte — et de ce qu'on
    # resservira ensuite.
    return None


def _jpeg_size(data: bytes) -> Tuple[int, int, int]:
    """
    Largeur, hauteur et nombre de composantes d'un JPEG, lus dans ses marqueurs.

    Un JPEG de navigateur est en YCbCr (3 composantes, ``/DeviceRGB``) ; un
    JPEG en niveaux de gris en compte 1. Se tromper ferait un PDF aux couleurs
    inversées, d'où la lecture réelle plutôt qu'une supposition.
    """
    i = 2
    n = len(data)
    while i < n - 1:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        i += 2
        # Marqueurs sans charge utile.
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            continue
        if i + 2 > n:
            break
        length = struct.unpack(">H", data[i:i + 2])[0]
        # SOF0..SOF15, sauf DHT (C4), JPG (C8) et DAC (CC).
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[i + 3:i + 7])
            components = data[i + 7]
            return width, height, components
        i += length
    raise ValueError("Dimensions JPEG illisibles")


def assemble_pdf(images: Sequence[bytes]) -> bytes:
    """
    Réunit des JPEG en un PDF multipage (une page par image).

    Les octets JPEG sont embarqués tels quels en ``DCTDecode`` : aucune
    ré-encodage, donc aucune perte sur un texte petit. La page prend la taille
    de l'image en points (1 px = 1 pt) : le modèle s'en moque, et cela évite
    tout calcul de mise en page.
    """
    if not images:
        raise ValueError("Aucune image à assembler")

    objects: List[bytes] = []      # corps des objets, index = numéro - 1
    pages_refs: List[int] = []

    # 1 = catalogue, 2 = arbre des pages ; les pages suivent par blocs de 3.
    objects.append(b"")            # réservé (catalogue)
    objects.append(b"")            # réservé (pages)

    for data in images:
        width, height, components = _jpeg_size(data)
        color = b"/DeviceGray" if components == 1 else b"/DeviceRGB"
        page_no = len(objects) + 1          # objet /Page
        content_no = page_no + 1            # objet /Contents
        image_no = page_no + 2              # objet /XObject

        contenu = (
            f"q\n{width} 0 0 {height} 0 0 cm\n/Im0 Do\nQ\n".encode("ascii")
        )
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "
            + f"{width} {height}".encode("ascii")
            + b"] /Resources << /XObject << /Im0 "
            + f"{image_no} 0 R".encode("ascii")
            + b" >> >> /Contents "
            + f"{content_no} 0 R".encode("ascii")
            + b" >>"
        )
        objects.append(
            b"<< /Length " + str(len(contenu)).encode("ascii")
            + b" >>\nstream\n" + contenu + b"endstream"
        )
        objects.append(
            b"<< /Type /XObject /Subtype /Image /Width "
            + str(width).encode("ascii")
            + b" /Height " + str(height).encode("ascii")
            + b" /ColorSpace " + color
            + b" /BitsPerComponent 8 /Filter /DCTDecode /Length "
            + str(len(data)).encode("ascii")
            + b" >>\nstream\n" + data + b"\nendstream"
        )
        pages_refs.append(page_no)

    kids = b" ".join(f"{n} 0 R".encode("ascii") for n in pages_refs)
    objects[0] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[1] = (
        b"<< /Type /Pages /Kids [" + kids + b"] /Count "
        + str(len(pages_refs)).encode("ascii") + b" >>"
    )

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: List[int] = []
    for index, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode("ascii") + body + b"\nendobj\n"

    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("ascii")
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode("ascii")
    out += (
        b"trailer\n<< /Size " + str(len(objects) + 1).encode("ascii")
        + b" /Root 1 0 R >>\nstartxref\n" + str(xref).encode("ascii")
        + b"\n%%EOF\n"
    )
    return bytes(out)


#: Paliers de réduction des pages quand un dossier dépasse le budget d'envoi :
#: (échelle, qualité ffmpeg — 2 = meilleure, 31 = pire). Du plus fidèle au
#: plus petit ; le premier qui tient sous le budget est retenu.
_SHRINK_STEPS = ((0.8, 4), (0.65, 6), (0.5, 8))


def jpeg_streams(data: bytes) -> List[bytes]:
    """
    Les JPEG embarqués dans un PDF (filtre ``DCTDecode``), dans l'ordre du
    fichier.

    Nos PDF sont assemblés en copiant les JPEG tels quels (voir
    ``assemble_pdf``) : les retrouver suffit à les ré-encoder. Un PDF importé
    peut n'en contenir aucun (texte vectoriel, PNG) — la liste est alors vide,
    et l'appelant le laisse tel quel.
    """
    flux: List[bytes] = []
    curseur = 0
    while True:
        debut = data.find(b"\xff\xd8\xff", curseur)
        if debut < 0:
            break
        # Dans les données entropiques d'un JPEG, 0xFF n'est suivi que d'un 0x00
        # (bourrage) ou d'un marqueur de redémarrage : un vrai EOI ne peut pas
        # s'y cacher, donc la première paire FFD9 ferme bien l'image.
        fin = data.find(b"\xff\xd9", debut + 3)
        if fin < 0:
            break
        flux.append(data[debut:fin + 2])
        curseur = fin + 2
    return flux


def _jpeg_reencode(jpeg: bytes, echelle: float, qualite: int) -> Optional[bytes]:
    """
    Ré-encode un JPEG plus petit, avec ffmpeg (présent dans l'image).

    Aucune dépendance Python n'est ajoutée : ffmpeg est déjà là pour l'audio et
    son encodeur MJPEG suffit. Renvoie None si la page n'a pas pu être
    ré-encodée — l'appelant garde alors l'originale plutôt que de perdre une
    page.
    """
    if not shutil.which("ffmpeg"):
        return None
    with tempfile.TemporaryDirectory(prefix="consultai-page-") as dossier:
        source = os.path.join(dossier, "page.jpg")
        sortie = os.path.join(dossier, "page-small.jpg")
        with open(source, "wb") as fichier:
            fichier.write(jpeg)
        try:
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y", "-i", source,
                    # Largeur paire : l'encodeur MJPEG l'exige, sinon la sortie
                    # est refusée sans message clair.
                    "-vf", f"scale=trunc(iw*{echelle}/2)*2:-2",
                    "-q:v", str(qualite), sortie,
                ],
                check=True, capture_output=True, timeout=60,
            )
            with open(sortie, "rb") as fichier:
                return fichier.read()
        except (subprocess.SubprocessError, OSError):
            logger.warning("Réduction d'une page impossible (ffmpeg)", exc_info=True)
            return None


def shrink_to_fit(documents: Sequence[bytes], budget: int) -> Optional[List[bytes]]:
    """
    Réduit des PDF de pages photographiées jusqu'à tenir sous ``budget``.

    Essaie les paliers de ``_SHRINK_STEPS``, du plus fidèle au plus petit, et
    renvoie la première série qui tient. None si même le dernier palier
    dépasse, ou si un PDF ne contient aucun JPEG (rien à ré-encoder) et que le
    total reste trop lourd : l'appelant refuse alors la génération plutôt que
    de produire une note sur une partie du dossier.

    Les fichiers d'origine ne sont pas touchés — la réduction est éphémère,
    calculée pour l'envoi, page par page et sans perte de page.
    """
    if sum(len(d) for d in documents) <= budget:
        return list(documents)
    for echelle, qualite in _SHRINK_STEPS:
        reduits: List[bytes] = []
        for data in documents:
            pages = jpeg_streams(data)
            if not pages:
                reduits.append(data)
                continue
            petites = [
                page for page in
                (_jpeg_reencode(original, echelle, qualite) for original in pages)
                if page
            ]
            if len(petites) != len(pages):
                # Une page perdue serait une page oubliée en silence : on
                # garde le document tel quel plutôt que d'en envoyer un amputé.
                reduits.append(data)
                continue
            reduits.append(assemble_pdf(petites))
        if sum(len(d) for d in reduits) <= budget:
            return reduits
    return None


def inspect_pages(data: bytes, mime_type: str, pages: int) -> dict:
    """
    Ce qu'on peut dire LOCALEMENT des pages : dimensions, aperçu possible.

    Aucun modèle n'est appelé : les JPEG d'un PDF assemblé sont déjà les
    photos d'origine, et leurs dimensions se lisent dans l'en-tête SOF. Le
    résultat est un fait sur le fichier — pas un verdict de lisibilité. Une
    page dont l'image ne se décode pas est simplement absente de ``pages`` :
    l'écran la montre « aperçu impossible » sans bloquer le document.
    """
    total = max(1, int(pages or 1))
    apercu: List[dict] = []
    if (mime_type or "").startswith("image/"):
        try:
            largeur, hauteur, _ = _jpeg_size(data)
        except (ValueError, struct.error, IndexError):
            return {"count": 1, "reason": "unreadable", "pages": []}
        apercu.append({
            "page": 1,
            "width": largeur,
            "height": hauteur,
            "low_res": max(largeur, hauteur) < PREVIEW_MIN_LONG_SIDE,
        })
        return {"count": 1, "reason": "", "pages": apercu}

    flux = jpeg_streams(data)
    for index, jpeg in enumerate(flux[:total], 1):
        try:
            largeur, hauteur, _ = _jpeg_size(jpeg)
        except (ValueError, struct.error, IndexError):
            continue
        apercu.append({
            "page": index,
            "width": largeur,
            "height": hauteur,
            "low_res": max(largeur, hauteur) < PREVIEW_MIN_LONG_SIDE,
        })
    # Un PDF peut omettre des JPEG : texte vectoriel, PNG encapsulé, page de
    # garde. On le dit sans deviner — l'écran ouvrira le PDF pour ces pages.
    if not flux:
        reason = "no_jpeg" if (b"/Subtype /Image" in data or b"/Subtype/Image" in data) else "text"
    elif len(apercu) < total:
        reason = "partial"
    else:
        reason = ""
    return {"count": total, "reason": reason, "pages": apercu}


def page_jpeg(document: Document, data: bytes, page: int) -> Optional[bytes]:
    """L'image d'UNE page (JPEG du PDF, ou le fichier lui-même si c'est une image)."""
    if (document.mime_type or "").startswith("image/"):
        return data if page == 1 else None
    flux = jpeg_streams(data)
    if 1 <= page <= len(flux):
        return flux[page - 1]
    return None


def page_thumbnail(jpeg: bytes, largeur: int = PREVIEW_THUMB_WIDTH) -> bytes:
    """Vignette JPEG d'une page ; l'originale si ffmpeg refuse ou n'est pas là."""
    try:
        largeur_page, _, _ = _jpeg_size(jpeg)
    except (ValueError, struct.error, IndexError):
        return jpeg
    echelle = min(1.0, float(largeur) / max(1, largeur_page))
    if echelle >= 0.95:
        return jpeg
    return _jpeg_reencode(jpeg, echelle, 5) or jpeg


def _register(
    db: Session,
    consultation: Consultation,
    relative: str,
    mime_type: str,
    size_bytes: int,
    pages: int,
    title: str = "",
    pages_json: str = "",
) -> Document:
    document = Document(
        consultation_id=consultation.id,
        owner=consultation.owner,
        filename=relative,
        mime_type=(mime_type or "image/jpeg")[:100],
        size_bytes=size_bytes,
        pages=max(1, int(pages or 1)),
        title=(title or "")[:200],
        pages_json=pages_json or "",
    )
    db.add(document)
    # Le brouillon vient de changer de contenu : sans ce repère, la purge de
    # rétention (heures depuis ``updated_at``) pourrait emporter un dossier
    # dont les documents sont le seul contenu — et laisser leurs fichiers
    # orphelins sur le disque.
    consultation.updated_at = utcnow()
    db.commit()
    db.refresh(document)
    logger.info(
        "Document %s conservé avec la consultation %s (%.1f Mo, %s page(s), %s)",
        document.id, consultation.id, size_bytes / 1048576, document.pages, mime_type,
    )
    return document


def store_bytes(
    db: Session,
    consultation: Consultation,
    data: bytes,
    mime_type: str,
    pages: int = 1,
) -> Document:
    """Écrit un document reçu en mémoire (photo redimensionnée ou PDF)."""
    name = f"{uuid.uuid4().hex}{_extension(mime_type)}"
    destination = os.path.join(_directory(consultation.id), name)
    with open(destination, "wb") as handle:
        handle.write(data)
    apercu = inspect_pages(data, mime_type, pages)
    return _register(
        db, consultation, os.path.join(str(consultation.id), name),
        mime_type, len(data), pages,
        pages_json=json.dumps(apercu, ensure_ascii=False),
    )


def store_images_as_document(
    db: Session,
    consultation: Consultation,
    images: Sequence[bytes],
) -> Document:
    """
    Range des photos comme UN document : la première reste l'image de
    référence, l'ensemble devient un PDF multipage.

    C'est la voie normale quand le clinicien photographie un rapport page par
    page : sans cet assemblage, le modèle recevrait cinq images indépendantes
    et devrait deviner qu'elles vont ensemble.
    """
    if len(images) == 1:
        return store_bytes(db, consultation, images[0], "image/jpeg", pages=1)
    pdf = assemble_pdf(images)
    return store_bytes(db, consultation, pdf, "application/pdf", pages=len(images))


def replace_file(document: Document, data: bytes, mime_type: str, pages: int) -> None:
    """Réécrit le fichier d'un document déjà en base (relecture d'une page)."""
    path = absolute_path(document)
    with open(path, "wb") as handle:
        handle.write(data)
    document.mime_type = (mime_type or document.mime_type)[:100]
    document.size_bytes = len(data)
    document.pages = max(1, int(pages or 1))
    document.pages_json = json.dumps(
        inspect_pages(data, document.mime_type, document.pages), ensure_ascii=False
    )


def for_consultation(db: Session, consultation_id: int) -> List[Document]:
    return list(
        db.scalars(
            select(Document)
            .where(Document.consultation_id == consultation_id)
            .order_by(Document.created_at, Document.id)
        )
    )


def delete_one(db: Session, document: Document) -> None:
    try:
        os.remove(absolute_path(document))
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Document %s : fichier non supprimé — %s", document.id, exc)
    db.delete(document)
    db.commit()


def delete_for_consultation(db: Session, consultation_id: int) -> int:
    """Appelée à la suppression d'un brouillon : rien ne doit survivre."""
    rows = for_consultation(db, consultation_id)
    for document in rows:
        try:
            os.remove(absolute_path(document))
        except FileNotFoundError:
            pass
        except OSError as exc:
            logger.warning("Document %s : fichier non supprimé — %s", document.id, exc)
        db.delete(document)
    shutil.rmtree(
        os.path.join(settings.documents_dir, str(consultation_id)), ignore_errors=True
    )
    if rows:
        logger.info("Consultation %s : %d document(s) supprimé(s)", consultation_id, len(rows))
    return len(rows)


def purge_orphans(db: Session) -> int:
    """
    Efface les fichiers sans ligne correspondante.

    La purge de rétention supprime la ligne ET les fichiers ; ce nettoyage-ci
    couvre le cas inverse (fichier écrit puis transaction perdue), qui laisse
    sinon un document patient invisible à toute suppression.
    """
    removed = 0
    root = settings.documents_dir
    if not os.path.isdir(root):
        return 0
    known = {document.filename for document in db.scalars(select(Document))}
    for entry in os.listdir(root):
        folder = os.path.join(root, entry)
        if not os.path.isdir(folder):
            continue
        for name in os.listdir(folder):
            relative = os.path.join(entry, name)
            if relative in known:
                continue
            try:
                os.remove(os.path.join(folder, name))
                removed += 1
            except OSError:
                pass
        try:
            os.rmdir(folder)  # échoue si non vide, c'est voulu
        except OSError:
            pass
    if removed:
        logger.info("Purge : %d fichier(s) de document orphelin(s) supprimé(s)", removed)
    return removed
