import "./style.css";
import { BROWSER_ARCHIVE_LIMITS } from "../src/browser/archive.js";

const elements = {
  archiveButton: document.querySelector("#archive-button"),
  archiveInput: document.querySelector("#archive-input"),
  cancelButton: document.querySelector("#cancel-button"),
  diagnosticsCount: document.querySelector("#diagnostics-count"),
  diagnosticsList: document.querySelector("#diagnostics-list"),
  downloadCopy: document.querySelector("#download-copy"),
  downloadHeading: document.querySelector("#download-heading"),
  downloadReport: document.querySelector("#download-report"),
  downloadScript: document.querySelector("#download-script"),
  dropTitle: document.querySelector("#drop-title"),
  dropZone: document.querySelector("#drop-zone"),
  errorBox: document.querySelector("#error-box"),
  errorMessage: document.querySelector("#error-message"),
  extensionDescription: document.querySelector("#extension-description"),
  extensionMonogram: document.querySelector("#extension-monogram"),
  extensionName: document.querySelector("#extension-name"),
  extensionVersion: document.querySelector("#extension-version"),
  folderButton: document.querySelector("#folder-button"),
  folderInput: document.querySelector("#folder-input"),
  resetButton: document.querySelector("#reset-button"),
  resultsPanel: document.querySelector("#results-panel"),
  scoreGrid: document.querySelector("#score-grid"),
  selectedFile: document.querySelector("#selected-file"),
  selectedMeta: document.querySelector("#selected-meta"),
  selectedName: document.querySelector("#selected-name"),
  statusBox: document.querySelector("#status-box"),
  statusDetail: document.querySelector("#status-detail"),
  statusTitle: document.querySelector("#status-title"),
  viabilityBadge: document.querySelector("#viability-badge"),
  warningsCount: document.querySelector("#warnings-count"),
  warningsDetails: document.querySelector("#warnings-details"),
  warningsList: document.querySelector("#warnings-list"),
};

let currentInput = null;
let currentResult = null;
let worker = null;
let jobCounter = 0;

function formatBytes(value) {
  if (!Number.isFinite(value) || value < 0) return "Unknown size";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function setBusy(isBusy, title = "", detail = "") {
  elements.statusBox.hidden = !isBusy;
  elements.statusTitle.textContent = title;
  elements.statusDetail.textContent = detail;
  elements.archiveButton.disabled = isBusy;
  elements.folderButton.disabled = isBusy;
  elements.dropZone.setAttribute("aria-busy", String(isBusy));
}

function showError(error) {
  setBusy(false);
  elements.resultsPanel.hidden = true;
  elements.errorMessage.textContent = error?.message || String(error);
  elements.errorBox.hidden = false;
}

function clearError() {
  elements.errorBox.hidden = true;
  elements.errorMessage.textContent = "";
}

function setSelectedSummary(name, meta) {
  elements.selectedName.textContent = name;
  elements.selectedMeta.textContent = meta;
  elements.selectedFile.hidden = false;
  elements.resetButton.hidden = false;
  elements.dropZone.classList.add("has-selection");
  elements.dropTitle.textContent = "Extension ready to check";
}

async function serializeCurrentInput() {
  if (currentInput.kind === "archive") {
    if (currentInput.file.size > BROWSER_ARCHIVE_LIMITS.maxArchiveBytes) {
      throw new Error(
        `That package is ${formatBytes(currentInput.file.size)}; the browser limit is ${formatBytes(BROWSER_ARCHIVE_LIMITS.maxArchiveBytes)}.`,
      );
    }
    const bytes = await currentInput.file.arrayBuffer();
    return {
      payload: { kind: "archive", name: currentInput.file.name, bytes },
      transfer: [bytes],
    };
  }

  if (currentInput.files.length > BROWSER_ARCHIVE_LIMITS.maxEntries) {
    throw new Error(
      `That folder has more than ${BROWSER_ARCHIVE_LIMITS.maxEntries} files.`,
    );
  }
  const totalBytes = currentInput.files.reduce(
    (total, file) => total + file.size,
    0,
  );
  if (totalBytes > BROWSER_ARCHIVE_LIMITS.maxExpandedBytes) {
    throw new Error(
      `That folder is ${formatBytes(totalBytes)}; the browser limit is ${formatBytes(BROWSER_ARCHIVE_LIMITS.maxExpandedBytes)}.`,
    );
  }

  const oversizedFile = currentInput.files.find(
    (file) => file.size > BROWSER_ARCHIVE_LIMITS.maxEntryBytes,
  );
  if (oversizedFile) {
    throw new Error(
      `${oversizedFile.webkitRelativePath || oversizedFile.name} is ${formatBytes(oversizedFile.size)}; the per-file browser limit is ${formatBytes(BROWSER_ARCHIVE_LIMITS.maxEntryBytes)}.`,
    );
  }

  const entries = [];
  const transfer = [];
  for (const file of currentInput.files) {
    const data = await file.arrayBuffer();
    entries.push({ name: file.webkitRelativePath || file.name, data });
    transfer.push(data);
  }
  return { payload: { kind: "folder", entries }, transfer };
}

function stopWorker() {
  if (worker) worker.terminate();
  worker = null;
}

async function runConversion() {
  if (!currentInput) return;
  clearError();
  elements.resultsPanel.hidden = true;
  currentResult = null;
  stopWorker();
  const jobId = ++jobCounter;
  setBusy(true, "Reading extension", "Preparing files locally…");

  try {
    const serialized = await serializeCurrentInput();
    if (jobId !== jobCounter) return;
    worker = new Worker(new URL("../src/browser/worker.js", import.meta.url), {
      type: "module",
      name: "extension-converter",
    });
    worker.addEventListener("message", (event) => {
      if (event.data?.jobId !== jobId) return;
      if (event.data.type === "progress") {
        const titles = {
          reading: "Reading extension",
          analyzing: "Checking compatibility",
          complete: "Preparing downloads",
        };
        setBusy(
          true,
          titles[event.data.stage] || "Converting",
          `${event.data.detail}. Nothing is uploaded.`,
        );
      } else if (event.data.type === "result") {
        currentResult = event.data.result;
        setBusy(false);
        renderResult(currentResult);
        stopWorker();
      } else if (event.data.type === "error") {
        showError(
          new Error(event.data.error?.message || "Unknown conversion error"),
        );
        stopWorker();
      }
    });
    worker.addEventListener("error", (event) => {
      if (jobId !== jobCounter) return;
      showError(
        new Error(
          event.message || "The conversion worker stopped unexpectedly",
        ),
      );
      stopWorker();
    });
    worker.postMessage(
      { type: "convert", jobId, input: serialized.payload },
      serialized.transfer,
    );
  } catch (error) {
    if (jobId === jobCounter) showError(error);
  }
}

function appendScore(label, value, tone) {
  const item = document.createElement("div");
  item.className = `score-item ${tone}`;
  const count = document.createElement("strong");
  count.textContent = String(value);
  const text = document.createElement("span");
  text.textContent = label;
  item.append(count, text);
  elements.scoreGrid.append(item);
}

function renderFinding(finding) {
  const item = document.createElement("article");
  item.className = `diagnostic ${finding.status}`;
  const marker = document.createElement("span");
  marker.className = "diagnostic-marker";
  marker.textContent = finding.status === "unsupported" ? "!" : "~";
  const body = document.createElement("div");
  const heading = document.createElement("div");
  heading.className = "diagnostic-title";
  const title = document.createElement("strong");
  title.textContent = finding.capability;
  const status = document.createElement("span");
  status.textContent =
    finding.status === "unsupported" ? "Unsupported" : "Partial";
  heading.append(title, status);
  const description = document.createElement("p");
  description.textContent = finding.description;
  body.append(heading, description);
  if (finding.evidence?.length) {
    const evidence = document.createElement("small");
    evidence.textContent = `Found in ${finding.evidence
      .slice(0, 3)
      .map((item) => item.source || item.value)
      .join(", ")}${finding.evidence.length > 3 ? "…" : ""}`;
    body.append(evidence);
  }
  item.append(marker, body);
  elements.diagnosticsList.append(item);
}

function renderResult(result) {
  const { compatibility, extension, stats, warnings } = result;
  const viability = compatibility.viability;
  const badgeLabels = {
    compatible: "Compatible",
    degraded: "Needs review",
    blocked: "Blocked APIs found",
  };
  elements.viabilityBadge.className = `viability-badge ${viability}`;
  elements.viabilityBadge.textContent = badgeLabels[viability] || viability;
  elements.extensionName.textContent = extension.name;
  elements.extensionDescription.textContent =
    extension.description || "No description provided.";
  elements.extensionVersion.textContent = `v${extension.version}`;
  elements.extensionMonogram.textContent = (
    extension.name.match(/[A-Za-z0-9]/)?.[0] || "E"
  ).toUpperCase();

  elements.scoreGrid.replaceChildren();
  appendScore(
    "Supported",
    compatibility.summary.supported + compatibility.summary.polyfilled,
    "good",
  );
  appendScore("Partial", compatibility.summary.partial, "caution");
  appendScore("Unsupported", compatibility.summary.unsupported, "danger");
  appendScore("Output", formatBytes(stats.outputBytes), "neutral");

  const requiredDiagnostics = compatibility.findings.filter(
    (finding) =>
      finding.required && ["partial", "unsupported"].includes(finding.status),
  );
  elements.diagnosticsList.replaceChildren();
  if (requiredDiagnostics.length) {
    requiredDiagnostics.forEach(renderFinding);
    elements.diagnosticsCount.textContent = `${requiredDiagnostics.length} required ${
      requiredDiagnostics.length === 1 ? "item" : "items"
    }`;
  } else {
    const empty = document.createElement("div");
    empty.className = "diagnostics-empty";
    empty.textContent =
      "No required compatibility gaps were detected by static analysis.";
    elements.diagnosticsList.append(empty);
    elements.diagnosticsCount.textContent = "No required gaps";
  }

  elements.warningsList.replaceChildren();
  const extraWarnings = warnings.filter(
    (warning) =>
      !warning.startsWith("partial:") && !warning.startsWith("unsupported:"),
  );
  elements.warningsDetails.hidden = extraWarnings.length === 0;
  elements.warningsCount.textContent = extraWarnings.length
    ? `(${extraWarnings.length})`
    : "";
  extraWarnings.forEach((warning) => {
    const item = document.createElement("li");
    item.textContent = warning;
    elements.warningsList.append(item);
  });

  if (viability === "blocked") {
    elements.downloadHeading.textContent = "Download for manual repair";
    elements.downloadCopy.textContent =
      "The script was generated, but required browser APIs are missing. Keep and read the report.";
    elements.downloadScript.textContent = "Download with warnings";
  } else if (viability === "degraded") {
    elements.downloadHeading.textContent = "Review the partial mappings";
    elements.downloadCopy.textContent =
      "The script is ready to test. Behavior marked partial differs from a real extension.";
    elements.downloadScript.textContent = "Download userscript";
  } else {
    elements.downloadHeading.textContent = "Ready to test locally";
    elements.downloadCopy.textContent =
      "Static checks passed. Runtime behavior still depends on the extension and target site.";
    elements.downloadScript.textContent = "Download userscript";
  }

  elements.resultsPanel.hidden = false;
  elements.resultsPanel.scrollIntoView({ behavior: "instant", block: "start" });
}

function downloadBlob(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

function selectArchive(file) {
  if (!file) return;
  if (!/\.(?:zip|xpi|crx)$/i.test(file.name)) {
    showError(new Error("Choose a .zip, .xpi, or .crx extension package"));
    return;
  }
  currentInput = { kind: "archive", file };
  setSelectedSummary(file.name, formatBytes(file.size));
  runConversion();
}

function selectFolder(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  currentInput = { kind: "folder", files };
  const root = (files[0].webkitRelativePath || "Extension folder").split(
    "/",
  )[0];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  setSelectedSummary(
    root || "Extension folder",
    `${files.length} files · ${formatBytes(total)}`,
  );
  runConversion();
}

function reset() {
  jobCounter += 1;
  stopWorker();
  currentInput = null;
  currentResult = null;
  elements.archiveInput.value = "";
  elements.folderInput.value = "";
  elements.selectedFile.hidden = true;
  elements.resetButton.hidden = true;
  elements.resultsPanel.hidden = true;
  elements.dropZone.classList.remove("has-selection", "drag-over");
  elements.dropTitle.textContent = "Drop a ZIP, XPI, or CRX here";
  clearError();
  setBusy(false);
}

elements.archiveButton.addEventListener("click", (event) => {
  event.stopPropagation();
  elements.archiveInput.click();
});
elements.folderButton.addEventListener("click", (event) => {
  event.stopPropagation();
  elements.folderInput.click();
});
elements.archiveInput.addEventListener("change", () =>
  selectArchive(elements.archiveInput.files[0]),
);
elements.folderInput.addEventListener("change", () =>
  selectFolder(elements.folderInput.files),
);
elements.resetButton.addEventListener("click", reset);
elements.cancelButton.addEventListener("click", () => {
  jobCounter += 1;
  stopWorker();
  setBusy(false);
  elements.statusDetail.textContent = "Conversion cancelled.";
});
elements.dropZone.addEventListener("click", (event) => {
  if (!event.target.closest("button")) elements.archiveInput.click();
});
for (const eventName of ["dragenter", "dragover"]) {
  elements.dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropZone.classList.add("drag-over");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  elements.dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropZone.classList.remove("drag-over");
  });
}
elements.dropZone.addEventListener("drop", (event) => {
  const files = [...(event.dataTransfer?.files || [])];
  if (files.length !== 1) {
    showError(
      new Error("Drop one ZIP, XPI, or CRX package, or use Choose folder"),
    );
    return;
  }
  selectArchive(files[0]);
});
elements.downloadScript.addEventListener("click", () => {
  if (!currentResult) return;
  downloadBlob(
    currentResult.userscript,
    "text/javascript;charset=utf-8",
    currentResult.filenames.userscript,
  );
});
elements.downloadReport.addEventListener("click", () => {
  if (!currentResult) return;
  downloadBlob(
    `${JSON.stringify(currentResult.report, null, 2)}\n`,
    "application/json;charset=utf-8",
    currentResult.filenames.report,
  );
});
