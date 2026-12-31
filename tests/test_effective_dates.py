import io
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import import_legi as legi


class EffectiveDates(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.con = legi.open_db(self.root / "test.sqlite")
        legi.DEFERRED_IDS.clear()
        self.old_today = legi.TODAY
        legi.TODAY = "2027-01-01"
        # The default argument is bound at function definition.
        self.old_applicable = legi.applicable
        original = self.old_applicable
        legi.applicable = lambda etat, debut, fin, today="2027-01-01": original(etat, debut, fin, today)
        self.seq = 0

    def tearDown(self):
        legi.applicable = self.old_applicable
        legi.TODAY = self.old_today
        self.con.close()
        self.tmp.cleanup()

    def article(self, n, state, start, end="2999-01-01", num="L1", section="Section"):
        xml = f"""<ARTICLE><META_COMMUN><ID>LEGIARTI{n:012d}</ID></META_COMMUN>
        <META_ARTICLE><ETAT>{state}</ETAT><NUM>{num}</NUM><DATE_DEBUT>{start}</DATE_DEBUT>
        <DATE_FIN>{end}</DATE_FIN></META_ARTICLE>
        <CONTEXTE><TEXTE cid="LEGITEXT000000000001"><TITRE_TXT>Code du travail</TITRE_TXT>
        <TM><TITRE_TM>{section}</TITRE_TM></TM></TEXTE></CONTEXTE>
        <BLOC_TEXTUEL><CONTENU>Texte de l'article.</CONTENU></BLOC_TEXTUEL></ARTICLE>"""
        return (f"legi/global/code_en_vigueur/LEGITEXT000000000001/article/LEGIARTI{n:012d}.xml", xml)

    def archive(self, entries):
        self.seq += 1
        path = self.root / f"a{self.seq}.tar.gz"
        with tarfile.open(path, "w:gz") as t:
            for name, content in entries:
                data = content.encode()
                info = tarfile.TarInfo(name)
                info.size = len(data)
                t.addfile(info, io.BytesIO(data))
        return path

    def initial(self, entries):
        text = """<TEXTE_VERSION><META_COMMUN><ID>LEGITEXT000000000001</ID></META_COMMUN>
        <META_TEXTE_CHRONICLE><CID>LEGITEXT000000000001</CID></META_TEXTE_CHRONICLE>
        <META_TEXTE_VERSION><TITRE>Code du travail</TITRE><TITRE_LONG>Code du travail</TITRE_LONG>
        <NATURE>CODE</NATURE><ETAT>VIGUEUR</ETAT></META_TEXTE_VERSION></TEXTE_VERSION>"""
        legi.import_archive(self.con, self.archive([
            ("legi/global/code_en_vigueur/LEGITEXT000000000001/texte/version/text.xml", text)
        ] + entries))
        if not self.con.execute("SELECT 1 FROM texts").fetchone():
            self.con.execute("INSERT INTO texts(id,cid,kind,title,slug) VALUES ('LEGITEXT000000000001','LEGITEXT000000000001','code','Code du travail','code-du-travail')")

    def ids(self):
        return {int(r[0][8:]) for r in self.con.execute("SELECT id FROM articles")}

    def test_new_version_replaces_expired_version(self):
        self.initial([
            self.article(1, "ABROGE_DIFF", "2020-01-01", "2027-01-01"),
            self.article(2, "VIGUEUR_DIFF", "2027-01-01", "2028-01-01"),
            self.article(3, "VIGUEUR_DIFF", "2027-01-02", num="L2"),
        ])
        self.assertEqual(legi.promote_deferred(self.con, "2027-01-01"), 1)
        self.assertEqual(self.ids(), {2})
        self.assertEqual(self.con.execute("SELECT etat FROM articles").fetchone()[0], "ABROGE_DIFF")

    def test_prefers_official_current_version(self):
        self.initial([
            self.article(1, "VIGUEUR", "2026-09-01"),
            self.article(2, "VIGUEUR_DIFF", "2026-09-01"),
        ])
        self.assertEqual(legi.promote_deferred(self.con, "2027-01-01"), 0)
        self.assertEqual(self.ids(), {1})

    def test_later_update_or_deletion_cancels_deferred_article(self):
        self.initial([
            self.article(1, "VIGUEUR_DIFF", "2027-01-01", num="L1"),
            self.article(2, "VIGUEUR_DIFF", "2027-01-01", num="L2"),
        ])
        legi.apply_incremental(self.con, self.archive([
            self.article(1, "MODIFIE_MORT_NE", "2027-01-01", num="L1"),
            self.article(3, "VIGUEUR_DIFF", "2027-01-01", num="L3"),
            ("legi/liste_suppression_legi.dat", "LEGIARTI000000000002\n"),
        ]))
        self.assertEqual(legi.promote_deferred(self.con, "2027-01-01"), 1)
        self.assertEqual(self.ids(), {3})

    def test_distinct_annexes_with_same_number(self):
        self.initial([
            self.article(1, "ABROGE_DIFF", "2020-01-01", "2027-01-01", num="Annexe 7-4", section="A"),
            self.article(2, "VIGUEUR", "2024-01-01", num="Annexe 7-4", section="B"),
            self.article(3, "VIGUEUR_DIFF", "2027-01-01", num="Annexe 7-4", section="A"),
        ])
        legi.promote_deferred(self.con, "2027-01-01")
        self.assertEqual(self.ids(), {2, 3})


if __name__ == "__main__":
    unittest.main()
