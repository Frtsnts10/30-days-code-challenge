# 📄 PDF Merger & Splitter — Day 21 / 30

A desktop app (Java Swing + [FlatLaf](https://www.formdev.com/flatlaf/) dark theme) to merge several PDFs into one or split one PDF into many. PDF handling is done by [Apache PDFBox](https://pdfbox.apache.org/) 3.x.

- **Merge**: drag PDFs onto the window, reorder them (move up/down), pick an output file
- **Split**: by page ranges (`1-3,5,7-9`, one file per range or all combined into one) or every N pages
- Friendly errors for invalid/encrypted PDFs, out-of-range pages, bad syntax, output == input; asks before overwriting; work runs off the UI thread
- Core logic lives in `PdfTools` (no Swing) and is covered by a headless test runner

## Prerequisites

- JDK 17+ (developed on 21) — `java`, `javac`, `jar` on your PATH
- `curl` and internet access for the first build (downloads PDFBox + FlatLaf from Maven Central into `lib/`)

## Clone & build

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day21-pdf-merger-splitter
./build.sh
```

`build.sh` downloads the dependencies, compiles, **runs the tests**, and produces the runnable `pdf-merger-splitter.jar`.

## Run

```bash
java -jar pdf-merger-splitter.jar
```

1. **Merge tab** – drop PDFs on the window (or *Add PDFs…*), reorder with *Move up/down*, choose *Output file*, click **Merge**.
2. **Split tab** – drop one PDF (or *Browse…*), choose *Page ranges* or *Every N pages*, choose an output folder, click **Split**.

Example: splitting `report.pdf` (10 pages) with ranges `1-3,5,7-9` into `out/` creates

```
out/report_pages_1-3.pdf   (3 pages)
out/report_pages_5.pdf     (1 page)
out/report_pages_7-9.pdf   (3 pages)
```

With *Combine ranges into one file* ticked you get a single `report_pages_1-3_5_7-9.pdf` (7 pages). *Every 4 pages* gives `report_pages_1-4.pdf`, `report_pages_5-8.pdf`, `report_pages_9-10.pdf`.

Test output (`./build.sh`):

```
PASS  merge returns 5 pages
PASS  merge order A1 first, B2 last
...
30/30 passed
```

## Folder structure

```
day21-pdf-merger-splitter/
├── build.sh                         # download deps, compile, test, package jar
├── src/main/java/pdftool/PdfTools.java   # merge / split / range parser (headless)
├── src/main/java/pdftool/App.java        # Swing GUI
├── src/test/java/pdftool/PdfToolsTest.java  # test runner using generated PDFs
└── .gitignore                       # lib/, build/, *.jar are not committed
```

## Limitations / testing notes

- Password-protected PDFs are rejected with a clear message (no password prompt).
- Tested: core logic (30 checks on generated PDFs); the GUI was launched under Xvfb and both tabs were rendered/screenshotted. Real drag-and-drop from a file manager and the file-chooser/merge/split button flow were **not** exercised (headless environment); only code-reviewed.

## License

MIT — see [../LICENSE](../LICENSE).
