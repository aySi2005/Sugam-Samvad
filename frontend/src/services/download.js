export function saveDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function saveText(text, filename) {
  saveDownload(new Blob([text], { type: "text/plain;charset=utf-8" }), filename);
}
