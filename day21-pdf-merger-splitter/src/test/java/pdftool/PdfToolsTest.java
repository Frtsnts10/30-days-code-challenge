package pdftool;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.Loader;

import java.io.File;
import java.nio.file.Files;
import java.util.List;

/** Plain main-based test runner (no JUnit needed). Exit code 1 on failure. */
public class PdfToolsTest {
    static int failed = 0, run = 0;

    static void check(String name, boolean ok) {
        run++;
        if (!ok) failed++;
        System.out.println((ok ? "PASS  " : "FAIL  ") + name);
    }

    static File makePdf(File dir, String name, String tag, int pages) throws Exception {
        File f = new File(dir, name);
        try (PDDocument d = new PDDocument()) {
            for (int i = 1; i <= pages; i++) {
                PDPage p = new PDPage();
                d.addPage(p);
                try (PDPageContentStream cs = new PDPageContentStream(d, p)) {
                    cs.beginText();
                    cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 24);
                    cs.newLineAtOffset(72, 700);
                    cs.showText(tag + "-p" + i);
                    cs.endText();
                }
            }
            d.save(f);
        }
        return f;
    }

    static String text(File f, int page) throws Exception {
        try (PDDocument d = Loader.loadPDF(f)) {
            PDFTextStripper s = new PDFTextStripper();
            s.setStartPage(page); s.setEndPage(page);
            return s.getText(d).trim();
        }
    }

    static boolean fails(Runnable0 r) {
        try { r.run(); return false; } catch (PdfTools.PdfToolException e) { return true; } catch (Exception e) { return false; }
    }
    interface Runnable0 { void run() throws Exception; }

    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("pdftool-test").toFile();
        File a = makePdf(dir, "a.pdf", "A", 3), b = makePdf(dir, "b.pdf", "B", 2);
        File ten = makePdf(dir, "ten.pdf", "T", 10);

        // merge
        File m = new File(dir, "out/merged.pdf");
        check("merge returns 5 pages", PdfTools.merge(List.of(a, b), m) == 5);
        check("merge order A1 first, B2 last", text(m, 1).equals("A-p1") && text(m, 5).equals("B-p2"));
        check("merge reversed order", PdfTools.merge(List.of(b, a), m) == 5 && text(m, 1).equals("B-p1"));
        check("merge needs 2 files", fails(() -> PdfTools.merge(List.of(a), m)));
        check("merge refuses output == input", fails(() -> PdfTools.merge(List.of(a, b), a)));

        // bad inputs
        File junk = new File(dir, "junk.pdf");
        Files.writeString(junk.toPath(), "not a pdf");
        check("merge rejects invalid PDF", fails(() -> PdfTools.merge(List.of(a, junk), new File(dir, "x.pdf"))));
        check("pageCount rejects missing file", fails(() -> PdfTools.pageCount(new File(dir, "nope.pdf"))));
        check("pageCount ok", PdfTools.pageCount(ten) == 10);

        // range parser
        check("parse 1-3,5,7-9", PdfTools.parseRanges("1-3,5,7-9", 10).size() == 3);
        check("parse with spaces", PdfTools.parseRanges(" 1 - 3 , 5 ", 10).get(0)[1] == 3);
        for (String bad : new String[]{"", "0", "3-1", "11", "1-11", "a", "1,,2", "1-", "-3", "99999999999"})
            check("parse rejects \"" + bad + "\"", fails(() -> PdfTools.parseRanges(bad, 10)));

        // split by ranges (separate files)
        File o1 = new File(dir, "s1");
        List<File> r = PdfTools.splitByRanges(ten, "1-3,5,7-9", o1, false);
        check("ranges -> 3 files", r.size() == 3);
        check("file names", r.get(0).getName().equals("ten_pages_1-3.pdf") && r.get(1).getName().equals("ten_pages_5.pdf"));
        check("page counts 3/1/3", PdfTools.pageCount(r.get(0)) == 3 && PdfTools.pageCount(r.get(1)) == 1 && PdfTools.pageCount(r.get(2)) == 3);
        check("content of 7-9", text(r.get(2), 1).equals("T-p7") && text(r.get(2), 3).equals("T-p9"));

        // combined
        List<File> c = PdfTools.splitByRanges(ten, "1-3,5,7-9", new File(dir, "s2"), true);
        check("combined -> 1 file of 7 pages", c.size() == 1 && PdfTools.pageCount(c.get(0)) == 7 && text(c.get(0), 4).equals("T-p5"));

        // every N
        List<File> e = PdfTools.splitEvery(ten, 4, new File(dir, "s3"));
        check("every 4 of 10 -> 3 files (4,4,2)", e.size() == 3 && PdfTools.pageCount(e.get(2)) == 2);
        check("every 1 -> 10 files", PdfTools.splitEvery(ten, 1, new File(dir, "s4")).size() == 10);
        check("every 50 -> 1 file", PdfTools.splitEvery(ten, 50, new File(dir, "s5")).size() == 1);
        check("every 0 rejected", fails(() -> PdfTools.splitEvery(ten, 0, new File(dir, "s6"))));
        check("output dir that is a file rejected", fails(() -> PdfTools.splitEvery(ten, 2, junk)));

        System.out.println("\n" + (run - failed) + "/" + run + " passed");
        System.exit(failed == 0 ? 0 : 1);
    }
}
