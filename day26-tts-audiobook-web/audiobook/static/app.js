(() => {
  const $ = (id) => document.getElementById(id);
  const form = $("form"), fileIn = $("file"), text = $("text"), drop = $("drop");
  const show = (el, on) => (el.hidden = !on);
  let timer = null;

  function showError(msg) { $("error").textContent = msg; show($("error"), !!msg); }

  text.addEventListener("input", () => ($("count").textContent = text.value.length.toLocaleString()));

  function setFile(f) {
    $("dropTitle").textContent = f ? f.name : "Drop a .txt file here";
    $("dropHint").textContent = f ? `${(f.size / 1024).toFixed(1)} KB selected — click to change` : "or click to browse (max 2 MB)";
  }
  fileIn.addEventListener("change", () => setFile(fileIn.files[0]));
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileIn.click(); } });
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => {
    if (e.dataTransfer.files.length) { fileIn.files = e.dataTransfer.files; setFile(fileIn.files[0]); }
  });

  fetch("/api/engines").then((r) => r.json()).then((d) => {
    const sel = $("engine");
    d.engines.forEach((e) => {
      const o = document.createElement("option");
      o.value = e.name; o.textContent = e.label + (e.available ? "" : " — unavailable");
      o.disabled = !e.available; sel.appendChild(o);
    });
    sel.value = d.default;
  }).catch(() => showError("Could not load engines. Is the server running?"));

  async function poll(id) {
    try {
      const r = await fetch(`/api/jobs/${id}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Request failed");
      $("barFill").style.width = j.progress + "%";
      $("progText").textContent = j.status === "running"
        ? `Converting… ${j.progress}% (${j.done_chunks}/${j.chunks} parts)` : "Starting…";
      if (j.status === "done") return finish(j);
      if (j.status === "error") throw new Error(j.error);
      timer = setTimeout(() => poll(id), 800);
    } catch (e) { fail(e.message); }
  }

  function fail(msg) {
    clearTimeout(timer); show($("progress"), false); $("go").disabled = false; showError(msg);
  }

  function finish(j) {
    show($("progress"), false); $("go").disabled = false;
    $("player").src = `/api/jobs/${j.id}/audio`;
    $("dl").href = `/api/jobs/${j.id}/audio?download=1`;
    show($("result"), true);
    $("result").scrollIntoView({ behavior: "smooth" });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    showError(""); show($("result"), false);
    if (!fileIn.files.length && !text.value.trim()) return showError("Upload a .txt file or paste some text first.");
    const fd = new FormData(form);
    if (fileIn.files.length) fd.set("text", "");
    $("go").disabled = true; $("barFill").style.width = "0"; $("progText").textContent = "Uploading…";
    show($("progress"), true);
    try {
      const r = await fetch("/api/convert", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Conversion failed");
      poll(j.id);
    } catch (err) { fail(err.message || "Network error — please try again."); }
  });
})();
