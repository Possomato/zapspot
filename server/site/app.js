const tabs = document.querySelectorAll("[data-preview]");
for (const tab of tabs) {
  tab.addEventListener("click", () => {
    for (const option of tabs) {
      const selected = option === tab;
      option.setAttribute("aria-pressed", String(selected));
      document.getElementById(`preview-${option.dataset.preview}`).hidden = !selected;
    }
    document.getElementById("preview-context").textContent =
      tab.dataset.preview === "chat" ? "Registro de contato" : "Editor de workflows";
  });
}
