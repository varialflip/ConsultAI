"""
tests/test_documents.py — Documents photographiés (assemblage + aperçus).

Ces tests ne touchent PAS le réseau : ils vérifient l'assemblage PDF et ce que
le serveur sait dire des pages sans modèle — dimensions, vignette possible,
basse résolution. Un PDF mal formé ou une page oubliée en silence coûte cher ;
un aperçu qui ment sur une page serait pire que pas d'aperçu.

Exécuter dans le conteneur :

    docker cp tests/test_documents.py consultai-test:/tmp/
    docker exec consultai-test python3 /tmp/test_documents.py
"""

from __future__ import annotations

import struct
import unittest

from app import documents


def _jpeg(width: int, height: int, components: int = 3) -> bytes:
    """JPEG synthétique : SOI + APP0 + SOF0 + SOS + EOI (en-tête suffisant)."""
    app0 = (
        b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\x00"
        + b"\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    )
    sof = (
        b"\xff\xc0"
        + struct.pack(">H", 8 + 3 * components)
        + bytes([8])
        + struct.pack(">HH", height, width)
        + bytes([components])
        + b"".join(bytes([i + 1, 0x11, 0]) for i in range(components))
    )
    sos = b"\xff\xda" + struct.pack(">H", 8) + bytes([1, 1, 0, 0, 63, 0]) + b"\x00" * 32
    return b"\xff\xd8" + app0 + sof + sos + b"\xff\xd9"


class TestAssemblagePdf(unittest.TestCase):
    def test_dimensions_lues_dans_le_sof(self):
        self.assertEqual(documents._jpeg_size(_jpeg(1200, 1600)), (1200, 1600, 3))

    def test_une_page_par_image(self):
        pdf = documents.assemble_pdf([_jpeg(100, 200), _jpeg(300, 400)])
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertTrue(pdf.rstrip().endswith(b"%%EOF"))
        self.assertEqual(pdf.count(b"/Type /Page "), 2)
        self.assertIn(b"/Count 2", pdf)
        # Les octets JPEG sont embarqués tels quels, sans ré-encodage.
        self.assertEqual(pdf.count(b"/Filter /DCTDecode"), 2)

    def test_media_box_suit_l_image(self):
        pdf = documents.assemble_pdf([_jpeg(640, 480)])
        self.assertIn(b"/MediaBox [0 0 640 480]", pdf)

    def test_type_reel_prime_sur_le_type_declare(self):
        self.assertEqual(documents.normalize_mime("", _jpeg(10, 10)), "image/jpeg")
        self.assertEqual(
            documents.normalize_mime("application/pdf", b"%PDF-1.4 ..."), "application/pdf"
        )

    def test_svg_refuse(self):
        # Un SVG servi en ligne exécute du script : jamais un document patient.
        self.assertIsNone(documents.normalize_mime("image/svg+xml", b"<svg onload=alert(1)>"))
        self.assertIsNone(documents.normalize_mime("image/png", b"n'importe quoi"))


class TestApercuPages(unittest.TestCase):
    """Le fait local : dimensions, aperçu possible, basse résolution."""

    def test_pdf_de_deux_pages(self):
        pdf = documents.assemble_pdf([_jpeg(2313, 3072), _jpeg(2313, 3072)])
        meta = documents.inspect_pages(pdf, "application/pdf", 2)
        self.assertEqual(meta["count"], 2)
        self.assertEqual(meta["reason"], "")
        self.assertEqual([page["page"] for page in meta["pages"]], [1, 2])
        self.assertEqual(meta["pages"][0]["width"], 2313)
        self.assertFalse(meta["pages"][0]["low_res"])

    def test_page_basse_resolution_signalee(self):
        pdf = documents.assemble_pdf([_jpeg(800, 1067)])
        meta = documents.inspect_pages(pdf, "application/pdf", 1)
        self.assertTrue(meta["pages"][0]["low_res"])

    def test_pdf_texte_sans_apercu(self):
        pdf = b"%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF"
        meta = documents.inspect_pages(pdf, "application/pdf", 1)
        self.assertEqual(meta["reason"], "text")
        self.assertEqual(meta["pages"], [])

    def test_pdf_image_non_jpeg_sans_apercu(self):
        pdf = b"%PDF-1.4\n<< /Subtype /Image >>\n%%EOF"
        meta = documents.inspect_pages(pdf, "application/pdf", 1)
        self.assertEqual(meta["reason"], "no_jpeg")

    def test_image_unique(self):
        meta = documents.inspect_pages(_jpeg(1200, 1500), "image/jpeg", 1)
        self.assertEqual(meta["count"], 1)
        self.assertEqual(meta["pages"][0]["height"], 1500)
        self.assertTrue(meta["pages"][0]["low_res"])

    def test_page_jpeg_par_numero(self):
        pdf = documents.assemble_pdf([_jpeg(100, 200), _jpeg(300, 400)])
        faux = type("D", (), {"mime_type": "application/pdf"})()
        self.assertEqual(documents.page_jpeg(faux, pdf, 1), _jpeg(100, 200))
        self.assertIsNone(documents.page_jpeg(faux, pdf, 3))


class TestPagesALaNote(unittest.TestCase):
    """Réglage « Envoyer les pages à la note » : le PDF remplace le texte."""

    def test_sans_piece_jointe_le_prompt_reste_une_chaine(self):
        from app import llm

        self.assertEqual(llm._gemini_user_contents("consigne"), "consigne")

    def test_les_pages_precedent_le_texte(self):
        from app import llm

        contenu = llm._gemini_user_contents(
            "consigne", None, [(b"%PDF-1.4", "application/pdf")],
        )
        self.assertEqual(len(contenu), 2)
        self.assertEqual(contenu[-1], "consigne")

    def test_plafond_de_taille_rend_la_liste_vide(self):
        from unittest import mock

        from app import main

        faux = mock.Mock(id=1, filename="x.pdf", mime_type="application/pdf")
        with mock.patch.object(main.documents_service, "for_consultation",
                               return_value=[faux]), \
             mock.patch.object(main.documents_service, "absolute_path",
                               return_value=__file__):
            self.assertEqual(main._documents_attachments(None, 1, 10), [])


if __name__ == "__main__":
    unittest.main()
