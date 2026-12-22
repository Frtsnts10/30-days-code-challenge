package pdftool;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.multipdf.PDFMergerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** Headless core logic: merge, split and page-range parsing. No Swing dependencies. */
public final class PdfTools {
    private PdfTools() {}

    /** Friendly, user-presentable error. */
    public static class PdfToolException extends Exception {
        public PdfToolException(String m) { super(m); }
        public PdfToolException(String m, Throwable c) { super(m, c); }
    }

    /** Opens a PDF, translating low-level failures into friendly messages. */
    static PDDocument open(File f) throws PdfToolException {
        if (f == null || !f.isFile()) throw new PdfToolException("File not found: " + f);
        try {
            return Loader.loadPDF(f);
        } catch (org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException e) {
            throw new PdfToolException("\"" + f.getName() + "\" is password-protected. Remove the password first.", e);
        } catch (IOException e) {
            throw new PdfToolException("\"" + f.getName() + "\" is not a valid PDF (" + e.getMessage() + ").", e);
        }
    }

    public static int pageCount(File f) throws PdfToolException {
        try (PDDocument d = open(f)) { return d.getNumberOfPages(); }
        catch (IOException e) { throw new PdfToolException("Could not read " + f.getName(), e); }
    }

    /** Merges the inputs, in order, into out. Returns total pages written. */
    public static int merge(List<File> inputs, File out) throws PdfToolException {
        if (inputs == null || inputs.size() < 2) throw new PdfToolException("Add at least two PDF files to merge.");
        if (out == null) throw new PdfToolException("Choose an output file.");
        for (File in : inputs) {
            if (in.getAbsoluteFile().equals(out.getAbsoluteFile()))
                throw new PdfToolException("The output file must not be one of the inputs: " + in.getName());
        }
        List<PDDocument> opened = new ArrayList<>();
        try (PDDocument dest = new PDDocument()) {
            PDFMergerUtility m = new PDFMergerUtility();
            for (File in : inputs) {
                PDDocument d = open(in);
                opened.add(d);
                m.appendDocument(dest, d);
            }
            File parent = out.getAbsoluteFile().getParentFile();
            if (parent != null) parent.mkdirs();
            dest.save(out);
            return dest.getNumberOfPages();
        } catch (IOException e) {
            throw new PdfToolException("Could not write " + out.getName() + ": " + e.getMessage(), e);
        } finally {
            for (PDDocument d : opened) IOUtils.closeQuietly(d);
        }
    }

    /**
     * Parses "1-3,5,7-9" into 1-based inclusive {start,end} ranges, validated against pageCount.
     * Accepts spaces, and "-" ranges only in ascending order.
     */
    public static List<int[]> parseRanges(String spec, int pageCount) throws PdfToolException {
        if (spec == null || spec.isBlank()) throw new PdfToolException("Enter page ranges, e.g. 1-3,5,7-9.");
        List<int[]> out = new ArrayList<>();
        for (String part : spec.split(",")) {
            String p = part.replaceAll("\\s+", "");
            if (p.isEmpty()) throw new PdfToolException("Empty entry in page ranges \"" + spec.trim() + "\".");
            if (!p.matches("\\d+(-\\d+)?"))
                throw new PdfToolException("Invalid range \"" + p + "\". Use numbers like 5 or 3-7.");
            String[] ab = p.split("-");
            int a, b;
            try {
                a = Integer.parseInt(ab[0]);
                b = ab.length == 2 ? Integer.parseInt(ab[1]) : a;
            } catch (NumberFormatException e) {
                throw new PdfToolException("Page number too large in \"" + p + "\".");
            }
            if (a < 1 || b < a) throw new PdfToolException("Invalid range \"" + p + "\": pages start at 1 and must ascend.");
            if (b > pageCount) throw new PdfToolException("Range \"" + p + "\" is outside the document (" + pageCount + " pages).");
            out.add(new int[]{a, b});
        }
        return out;
    }

    /**
     * Splits by page ranges. If combine is false each range becomes its own file
     * (name_pages_1-3.pdf); if true all ranges are extracted, in order, into one file.
     */
    public static List<File> splitByRanges(File src, String spec, File outDir, boolean combine) throws PdfToolException {
        try (PDDocument doc = open(src)) {
            List<int[]> ranges = parseRanges(spec, doc.getNumberOfPages());
            List<List<int[]>> groups = new ArrayList<>();
            if (combine) groups.add(ranges);
            else for (int[] r : ranges) groups.add(List.of(r));
            return write(doc, groups, src, outDir);
        } catch (IOException e) {
            throw new PdfToolException("Could not split " + src.getName() + ": " + e.getMessage(), e);
        }
    }

    /** Splits into consecutive chunks of n pages. */
    public static List<File> splitEvery(File src, int n, File outDir) throws PdfToolException {
        if (n < 1) throw new PdfToolException("Pages per file must be at least 1.");
        try (PDDocument doc = open(src)) {
            int total = doc.getNumberOfPages();
            List<List<int[]>> groups = new ArrayList<>();
            for (int s = 1; s <= total; s += n) groups.add(List.of(new int[]{s, Math.min(total, s + n - 1)}));
            return write(doc, groups, src, outDir);
        } catch (IOException e) {
            throw new PdfToolException("Could not split " + src.getName() + ": " + e.getMessage(), e);
        }
    }

    private static List<File> write(PDDocument doc, List<List<int[]>> groups, File src, File outDir)
            throws PdfToolException, IOException {
        if (outDir == null) throw new PdfToolException("Choose an output folder.");
        if (outDir.exists() && !outDir.isDirectory()) throw new PdfToolException("Output path is not a folder: " + outDir);
        if (!outDir.isDirectory() && !outDir.mkdirs()) throw new PdfToolException("Could not create folder: " + outDir);
        String base = src.getName().replaceFirst("(?i)\\.pdf$", "");
        List<File> made = new ArrayList<>();
        for (List<int[]> g : groups) {
            StringBuilder label = new StringBuilder();
            try (PDDocument part = new PDDocument()) {
                for (int[] r : g) {
                    for (int p = r[0]; p <= r[1]; p++) part.importPage(doc.getPage(p - 1));
                    if (label.length() > 0) label.append('_');
                    label.append(r[0] == r[1] ? String.valueOf(r[0]) : r[0] + "-" + r[1]);
                }
                File f = new File(outDir, base + "_pages_" + label + ".pdf");
                part.save(f);
                made.add(f);
            }
        }
        return made;
    }
}
