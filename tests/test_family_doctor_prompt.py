"""
tests/test_family_doctor_prompt.py — Sources du dossier dans le prompt.

Quatre garanties, sur le texte réellement assemblé :

1. La consigne des pages dit CE QUI SE RELÈVE et dans quelle rubrique (bilan,
   imagerie, antécédents, histoire sociale) — et interdit la ligne de synthèse :
   une valeur non citée est absente, jamais résumée en « bilan normal ».
2. La consigne des pages ne porte PAS le statut d'un document : il vit dans le
   cadrage système, seul endroit qui vaut dans les deux modes (pages jointes et
   bloc de texte relu).
3. Le prompt système délimite la règle « ce qui ne figure pas dans la dictée
   est retiré » quand des documents accompagnent la requête.
4. Le bloc des pages reste court : un test de taille empêche le retour de
   l'empilement d'exceptions (il faisait 3 090 caractères le 2026-11-24).

Et deux garanties sur la sélection du bilan (``extraction._inclus_par_defaut``) :
la liste du médecin et son veto décident, le drapeau du laboratoire ne décide
plus rien.

Exécuter dans le conteneur :

    docker cp tests/test_family_doctor_prompt.py consultai-test:/tmp/
    docker exec -e PYTHONPATH=/app python3 /tmp/test_family_doctor_prompt.py
"""

from __future__ import annotations

import unittest
from unittest import mock

from app import default_prompts, extraction, llm, runtime_config


def _user_prompt(**kwargs) -> str:
    return llm.build_user_prompt(
        kwargs.pop("transcript", ""),
        kwargs.pop("layout_format", "**Médecin de famille :**"),
        language="fr",
        **kwargs,
    )


class PagesPromptTest(unittest.TestCase):
    def test_les_pages_demandent_les_bilans(self):
        prompt = _user_prompt(documents_pages=True)
        self.assertIn("Investigation / Laboratoires", prompt)
        self.assertIn("une ligne pointée par analyte ET par date", prompt)
        self.assertIn("bilirubine à 90", prompt)

    def test_pas_de_ligne_de_synthese(self):
        """« reste du bilan sans particularité » est une affirmation sur ce
        qu'on n'a pas relevé : la consigne doit l'interdire, pas l'inviter."""
        bloc = default_prompts.DOCUMENTS_PROMPT_FR
        self.assertIn("aucune ligne de synthèse", bloc)
        self.assertIn("le silence vaut mieux qu'une affirmation", bloc)

    def test_le_statut_n_est_pas_dans_les_pages(self):
        """Il doit tenir dans les DEUX modes : il vit dans le cadrage système."""
        bloc = default_prompts.DOCUMENTS_PROMPT_FR
        self.assertNotIn("Impression", bloc)
        self.assertNotIn("HMA", bloc)

    def test_bloc_pages_reste_court(self):
        bloc = default_prompts.DOCUMENTS_PROMPT_FR
        self.assertLess(len(bloc), 3100, "le bloc de pages regonfle")

    def test_la_consigne_des_pages_vient_du_panneau(self):
        """Le texte réglé dans « Documents du dossier » est celui qui part —
        une constante du code ne doit pas reprendre la main."""
        with mock.patch.object(
            runtime_config, "documents_prompt", return_value="CONSIGNE RÉGLÉE"
        ):
            prompt = _user_prompt(documents_pages=True)
        self.assertIn("CONSIGNE RÉGLÉE", prompt)

    def test_pas_de_bloc_pages_en_mode_texte(self):
        prompt = _user_prompt(
            transcript="dictée",
            documents_block="Médecin de famille imprimé en tête du document : X — 1",
        )
        self.assertNotIn("CE QUI SE RELÈVE", prompt)


class ScopeTest(unittest.TestCase):
    def test_le_systeme_declare_les_documents_comme_sources(self):
        system = llm.build_system_prompt("gabarit", "général", "fr", documents=True)
        self.assertIn("CHAMP DES CONSIGNES", system)
        self.assertIn("documents du dossier fournis", system)
        self.assertIn("s'entend donc de la dictée ET des documents joints", system)

    def test_le_statut_vit_dans_le_cadrage(self):
        """Les trois règles retirées de la consigne des pages le 2026-12-07."""
        system = llm.build_system_prompt("gabarit", "général", "fr", documents=True)
        self.assertIn("problème CONNU", system)
        self.assertIn("L'Impression et le Plan ne se remplissent jamais", system)
        self.assertIn("L'HMA reste la rencontre", system)
        self.assertIn("la dictée l'emporte", system)

    def test_pas_de_cadrage_sans_documents(self):
        system = llm.build_system_prompt("gabarit", "général", "fr")
        self.assertNotIn("CHAMP DES CONSIGNES", system)

    def test_le_cadrage_suit_la_consigne_generale(self):
        """Le cadrage est en dernier : il précise la portée de la règle qui
        précède, sans la contredire."""
        system = llm.build_system_prompt("gabarit", "CONSIGNE GENERALE", "fr", documents=True)
        self.assertLess(system.index("CONSIGNE GENERALE"), system.index("CHAMP DES CONSIGNES"))


class LabsSelectionTest(unittest.TestCase):
    """Le drapeau du laboratoire ne verse plus rien à lui seul (2026-12-07)."""

    def _inclut(self, champs: dict, include: str = "", exclude: str = "") -> bool:
        def valeur(cle):
            return {"labs_always_include": include, "labs_always_exclude": exclude}.get(cle, "")

        with mock.patch.object(runtime_config, "value", valeur):
            return extraction._inclus_par_defaut("labs", champs)

    def test_la_liste_du_medecin_passe_avant_tout(self):
        self.assertTrue(self._inclut({"analyte": "Sodium", "pertinence": "routine"},
                                     include="sodium"))

    def test_le_veto_du_medecin_garde_le_dernier_mot(self):
        self.assertFalse(self._inclut({"analyte": "Fer sérique", "pertinence": "pertinent"},
                                      exclude="fer"))

    def test_un_drapeau_ne_suffit_plus(self):
        self.assertFalse(self._inclut({"analyte": "TIBC", "flag": "L",
                                       "pertinence": "anormal"}))

    def test_une_valeur_qui_pese_est_versee(self):
        self.assertTrue(self._inclut({"analyte": "Bilirubine", "value": "90",
                                      "pertinence": "pertinent"}))

    def test_sans_jugement_rien_n_est_verse(self):
        self.assertFalse(self._inclut({"analyte": "Amylase", "value": "300"}))


class GenerationPromptTest(unittest.TestCase):
    def test_les_pages_arrivent_au_modele(self):
        captured = {}

        def faux_flux(system, user, **params):
            captured["user"] = user
            captured["system"] = system
            yield "NOTE"
            return llm.Completion(text="NOTE", model="m", provider="gemini")

        with mock.patch.object(llm, "complete_stream", faux_flux), \
                mock.patch.object(llm, "active_model", lambda: "gemini-2.5-pro"), \
                mock.patch.object(llm, "active_temperature", lambda: 0.05), \
                mock.patch.object(llm, "active_provider", lambda: "gemini"), \
                mock.patch.object(llm, "audio_settings", lambda provider=None: {
                    "send_audio": True, "bypass_stt": False, "keep_transcript": True,
                    "max_minutes": 20.0, "send_audio_format": "ogg",
                }):
            flux = llm.generate_note_stream(
                "dictée", "sys", "**Médecin de famille :**", language="fr",
                system_override="SYS",
                documents=[(b"%PDF-1.4", "application/pdf")],
            )
            entree = flux.gi_frame.f_locals if hasattr(flux, "gi_frame") else {}
            try:
                while True:
                    next(flux)
            except StopIteration:
                pass

        self.assertNotIn("dossier_block", entree)
        self.assertIn("CE QUI SE RELÈVE", captured["user"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
