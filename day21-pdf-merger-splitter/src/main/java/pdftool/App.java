package pdftool;

import com.formdev.flatlaf.FlatDarkLaf;
import com.formdev.flatlaf.FlatLightLaf;

import javax.swing.*;
import java.awt.*;
import java.awt.datatransfer.DataFlavor;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

/** Swing front-end. All PDF work is delegated to {@link PdfTools}. */
public class App extends JFrame {
    private final DefaultListModel<File> model = new DefaultListModel<>();
    private final JList<File> list = new JList<>(model);
    private final JTextField mergeOut = new JTextField();
    private final JTextField splitIn = new JTextField();
    private final JTextField splitDir = new JTextField();
    private final JTextField spec = new JTextField("1-3,5");
    private final JSpinner every = new JSpinner(new SpinnerNumberModel(1, 1, 100000, 1));
    private final JRadioButton rangesMode = new JRadioButton("Page ranges", true);
    private final JRadioButton everyMode = new JRadioButton("Every N pages");
    private final JCheckBox combine = new JCheckBox("Combine ranges into one file");
    private final JTabbedPane tabs = new JTabbedPane();
    private final JLabel status = new JLabel("Drop PDF files anywhere on this window.");
    private final JProgressBar busy = new JProgressBar();

    public App() {
        super("PDF Merger & Splitter");
        setDefaultCloseOperation(EXIT_ON_CLOSE);
        tabs.addTab("Merge", mergePanel());
        tabs.addTab("Split", splitPanel());
        busy.setIndeterminate(true);
        busy.setVisible(false);
        JPanel bottom = new JPanel(new BorderLayout(8, 0));
        bottom.setBorder(BorderFactory.createEmptyBorder(6, 12, 8, 12));
        bottom.add(status, BorderLayout.CENTER);
        bottom.add(busy, BorderLayout.EAST);
        add(tabs, BorderLayout.CENTER);
        add(bottom, BorderLayout.SOUTH);
        installDrop();
        setSize(760, 520);
        setMinimumSize(new Dimension(620, 420));
        setLocationRelativeTo(null);
    }

    private JPanel mergePanel() {
        list.setCellRenderer(new DefaultListCellRenderer() {
            @Override public Component getListCellRendererComponent(JList<?> l, Object v, int i, boolean s, boolean f) {
                JLabel c = (JLabel) super.getListCellRendererComponent(l, v, i, s, f);
                File file = (File) v;
                c.setText((i + 1) + ".  " + file.getName() + "    —    " + file.getParent());
                c.setBorder(BorderFactory.createEmptyBorder(5, 8, 5, 8));
                return c;
            }
        });
        list.setSelectionMode(ListSelectionModel.MULTIPLE_INTERVAL_SELECTION);
        JScrollPane sp = new JScrollPane(list);

        JPanel btns = new JPanel(new GridLayout(0, 1, 0, 6));
        btns.add(button("Add PDFs…", e -> addViaChooser()));
        btns.add(button("Move up", e -> move(-1)));
        btns.add(button("Move down", e -> move(1)));
        btns.add(button("Remove", e -> removeSelected()));
        btns.add(button("Clear", e -> model.clear()));
        JPanel east = new JPanel(new BorderLayout());
        east.add(btns, BorderLayout.NORTH);

        JButton go = button("Merge", e -> doMerge());
        go.putClientProperty("JButton.buttonType", "roundRect");
        JPanel out = new JPanel(new BorderLayout(6, 0));
        out.add(new JLabel("Output file:"), BorderLayout.WEST);
        out.add(mergeOut, BorderLayout.CENTER);
        JPanel outBtns = new JPanel(new GridLayout(1, 0, 6, 0));
        outBtns.add(button("Browse…", e -> {
            JFileChooser fc = new JFileChooser();
            fc.setSelectedFile(new File("merged.pdf"));
            if (fc.showSaveDialog(this) == JFileChooser.APPROVE_OPTION) mergeOut.setText(withPdf(fc.getSelectedFile()).getPath());
        }));
        outBtns.add(go);
        out.add(outBtns, BorderLayout.EAST);

        JPanel p = new JPanel(new BorderLayout(10, 10));
        p.setBorder(BorderFactory.createEmptyBorder(12, 12, 8, 12));
        p.add(new JLabel("Files are merged top to bottom. Drag PDFs in, then reorder."), BorderLayout.NORTH);
        p.add(sp, BorderLayout.CENTER);
        p.add(east, BorderLayout.EAST);
        p.add(out, BorderLayout.SOUTH);
        return p;
    }

    private JPanel splitPanel() {
        ButtonGroup g = new ButtonGroup();
        g.add(rangesMode); g.add(everyMode);
        Runnable sync = () -> {
            spec.setEnabled(rangesMode.isSelected());
            combine.setEnabled(rangesMode.isSelected());
            every.setEnabled(everyMode.isSelected());
        };
        rangesMode.addActionListener(e -> sync.run());
        everyMode.addActionListener(e -> sync.run());
        every.setValue(2);
        sync.run();
        spec.setToolTipText("e.g. 1-3,5,7-9  (each entry becomes its own file unless combined)");

        JPanel p = new JPanel(new GridBagLayout());
        p.setBorder(BorderFactory.createEmptyBorder(16, 16, 8, 16));
        GridBagConstraints c = new GridBagConstraints();
        c.insets = new Insets(6, 4, 6, 4);
        c.fill = GridBagConstraints.HORIZONTAL;

        c.gridy = 0; c.gridx = 0; c.weightx = 0; p.add(new JLabel("Source PDF:"), c);
        c.gridx = 1; c.weightx = 1; p.add(splitIn, c);
        c.gridx = 2; c.weightx = 0; p.add(button("Browse…", e -> {
            JFileChooser fc = new JFileChooser();
            if (fc.showOpenDialog(this) == JFileChooser.APPROVE_OPTION) setSplitSource(fc.getSelectedFile());
        }), c);

        c.gridy = 1; c.gridx = 0; p.add(rangesMode, c);
        c.gridx = 1; p.add(spec, c);
        c.gridx = 2; p.add(combine, c);

        c.gridy = 2; c.gridx = 0; p.add(everyMode, c);
        c.gridx = 1; JPanel ev = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0));
        ev.add(every); ev.add(new JLabel("   pages per file"));
        p.add(ev, c);

        c.gridy = 3; c.gridx = 0; p.add(new JLabel("Output folder:"), c);
        c.gridx = 1; p.add(splitDir, c);
        c.gridx = 2; p.add(button("Browse…", e -> {
            JFileChooser fc = new JFileChooser();
            fc.setFileSelectionMode(JFileChooser.DIRECTORIES_ONLY);
            if (fc.showOpenDialog(this) == JFileChooser.APPROVE_OPTION) splitDir.setText(fc.getSelectedFile().getPath());
        }), c);

        c.gridy = 4; c.gridx = 2; c.anchor = GridBagConstraints.EAST;
        p.add(button("Split", e -> doSplit()), c);
        c.gridy = 5; c.gridx = 0; c.gridwidth = 3; c.weighty = 1; c.fill = GridBagConstraints.BOTH;
        p.add(new JLabel(), c);
        return p;
    }

    private JButton button(String t, java.awt.event.ActionListener a) {
        JButton b = new JButton(t);
        b.addActionListener(a);
        return b;
    }

    private void installDrop() { applyDrop(getContentPane()); }

    /** Installs a file-drop handler on a component and all children; other transfers (text paste/drag) fall through. */
    private void applyDrop(Container c) {
        if (c instanceof JComponent jc) {
            TransferHandler orig = jc.getTransferHandler();
            jc.setTransferHandler(new TransferHandler() {
                private boolean files(TransferSupport s) { return s.isDataFlavorSupported(DataFlavor.javaFileListFlavor); }
                @Override public boolean canImport(TransferSupport s) { return files(s) || (orig != null && orig.canImport(s)); }
                @Override public boolean importData(TransferSupport s) {
                    if (!files(s)) return orig != null && orig.importData(s);
                    try {
                        @SuppressWarnings("unchecked")
                        List<File> f = (List<File>) s.getTransferable().getTransferData(DataFlavor.javaFileListFlavor);
                        handleDropped(f);
                        return true;
                    } catch (Exception e) { return false; }
                }
                @Override public int getSourceActions(JComponent x) { return orig == null ? NONE : orig.getSourceActions(x); }
                @Override protected java.awt.datatransfer.Transferable createTransferable(JComponent x) { return null; }
                @Override public void exportToClipboard(JComponent x, java.awt.datatransfer.Clipboard cb, int a) throws IllegalStateException {
                    if (orig != null) orig.exportToClipboard(x, cb, a);
                }
            });
        }
        for (Component ch : c.getComponents()) if (ch instanceof Container cc) applyDrop(cc);
    }

    private void handleDropped(List<File> files) {
        if (tabs.getSelectedIndex() == 1) { // Split tab: first PDF is the source
            for (File f : files) if (isPdf(f)) { setSplitSource(f); return; }
            error("Drop a .pdf file to split.");
        } else addFiles(files);
    }

    private static boolean isPdf(File f) { return f.isFile() && f.getName().toLowerCase().endsWith(".pdf"); }

    private void addViaChooser() {
        JFileChooser fc = new JFileChooser();
        fc.setMultiSelectionEnabled(true);
        fc.setFileFilter(new javax.swing.filechooser.FileNameExtensionFilter("PDF files", "pdf"));
        if (fc.showOpenDialog(this) == JFileChooser.APPROVE_OPTION) addFiles(List.of(fc.getSelectedFiles()));
    }

    private void addFiles(List<File> files) {
        int added = 0, skipped = 0;
        for (File f : files) {
            if (isPdf(f)) { model.addElement(f); added++; } else skipped++;
        }
        status.setText("Added " + added + " file(s)" + (skipped > 0 ? ", ignored " + skipped + " non-PDF item(s)" : "") + ".");
    }

    private void move(int d) {
        int[] sel = list.getSelectedIndices();
        if (sel.length == 0) return;
        List<Integer> out = new ArrayList<>();
        if (d < 0) {
            for (int i : sel) { int j = Math.max(i - 1, out.isEmpty() ? 0 : out.get(out.size() - 1) + 1); swap(i, j); out.add(j); }
        } else {
            for (int k = sel.length - 1; k >= 0; k--) {
                int i = sel[k];
                int j = Math.min(i + 1, out.isEmpty() ? model.size() - 1 : out.get(out.size() - 1) - 1);
                swap(i, j); out.add(j);
            }
        }
        list.setSelectedIndices(out.stream().mapToInt(Integer::intValue).toArray());
    }

    private void swap(int i, int j) {
        if (i == j) return;
        File t = model.get(i);
        model.set(i, model.get(j));
        model.set(j, t);
    }

    private void removeSelected() {
        int[] sel = list.getSelectedIndices();
        for (int k = sel.length - 1; k >= 0; k--) model.remove(sel[k]);
    }

    private void setSplitSource(File f) {
        splitIn.setText(f.getPath());
        if (splitDir.getText().isBlank() && f.getParentFile() != null) splitDir.setText(f.getParentFile().getPath());
        try { status.setText(f.getName() + ": " + PdfTools.pageCount(f) + " pages."); }
        catch (PdfTools.PdfToolException e) { error(e.getMessage()); }
    }

    private static File withPdf(File f) {
        return f.getName().toLowerCase().endsWith(".pdf") ? f : new File(f.getPath() + ".pdf");
    }

    private void doMerge() {
        if (mergeOut.getText().isBlank()) { error("Choose an output file first."); return; }
        List<File> in = java.util.Collections.list(model.elements());
        File out = withPdf(new File(mergeOut.getText().trim()));
        if (out.exists() && !confirmOverwrite(out)) return;
        runAsync("Merging…", () -> {
            int pages = PdfTools.merge(in, out);
            return "Merged " + in.size() + " files (" + pages + " pages) → " + out.getPath();
        });
    }

    private void doSplit() {
        String src = splitIn.getText().trim(), dir = splitDir.getText().trim();
        if (src.isEmpty()) { error("Choose a source PDF first."); return; }
        if (dir.isEmpty()) { error("Choose an output folder first."); return; }
        boolean ranges = rangesMode.isSelected(), comb = combine.isSelected();
        String s = spec.getText();
        int n = (Integer) every.getValue();
        runAsync("Splitting…", () -> {
            List<File> r = ranges ? PdfTools.splitByRanges(new File(src), s, new File(dir), comb)
                                  : PdfTools.splitEvery(new File(src), n, new File(dir));
            return "Created " + r.size() + " file(s) in " + dir;
        });
    }

    private boolean confirmOverwrite(File f) {
        return JOptionPane.showConfirmDialog(this, f.getName() + " already exists. Overwrite?", "Overwrite?",
                JOptionPane.YES_NO_OPTION, JOptionPane.WARNING_MESSAGE) == JOptionPane.YES_OPTION;
    }

    private interface Job { String run() throws PdfTools.PdfToolException; }

    private void runAsync(String msg, Job job) {
        status.setText(msg);
        busy.setVisible(true);
        new SwingWorker<String, Void>() {
            @Override protected String doInBackground() throws Exception { return job.run(); }
            @Override protected void done() {
                busy.setVisible(false);
                try { status.setText(get()); JOptionPane.showMessageDialog(App.this, status.getText(), "Done", JOptionPane.INFORMATION_MESSAGE); }
                catch (Exception e) {
                    Throwable t = e.getCause() != null ? e.getCause() : e;
                    error(t instanceof PdfTools.PdfToolException ? t.getMessage() : "Unexpected error: " + t);
                }
            }
        }.execute();
    }

    private void error(String m) {
        status.setText("⚠ " + m);
        JOptionPane.showMessageDialog(this, m, "Problem", JOptionPane.ERROR_MESSAGE);
    }

    public static void main(String[] args) {
        boolean dark = args.length > 0 && args[0].equals("--light") ? false : true;
        if (dark) FlatDarkLaf.setup(); else FlatLightLaf.setup();
        UIManager.put("Component.arc", 10);
        UIManager.put("Button.arc", 10);
        SwingUtilities.invokeLater(() -> new App().setVisible(true));
    }
}
