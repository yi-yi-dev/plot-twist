/**
 * Confirmation dialog in the app's style (white card, the plot menu's buttons), instead of the
 * browser's confirm(). Resolves to true when confirmed.
 */
export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false, warning = null }) {
    return new Promise((resolve) => {
        const backdrop = document.createElement("div");
        backdrop.className = "pt-dialog-backdrop";

        const dialog = document.createElement("div");
        dialog.className = "pt-dialog";
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");

        const h = document.createElement("h3");
        h.textContent = title;
        dialog.appendChild(h);

        if (warning) {
            const w = document.createElement("div");
            w.className = "pt-dialog-warning";
            w.textContent = warning;
            dialog.appendChild(w);
        }

        const p = document.createElement("p");
        p.textContent = message;
        dialog.appendChild(p);

        const buttons = document.createElement("div");
        buttons.className = "fieldSelection-buttons-container";
        const cancel = document.createElement("button");
        cancel.className = "plot-button cancel-button";
        cancel.textContent = "Cancel";
        const ok = document.createElement("button");
        ok.className = `plot-button ${danger ? "danger-button" : "create-plot-button"}`;
        ok.textContent = confirmLabel;
        buttons.append(cancel, ok);
        dialog.appendChild(buttons);

        const close = (result) => {
            document.removeEventListener("keydown", onKey);
            backdrop.remove();
            resolve(result);
        };
        const onKey = (e) => {
            if (e.key === "Escape") close(false);
            if (e.key === "Enter") close(true);
        };
        cancel.addEventListener("click", () => close(false));
        ok.addEventListener("click", () => close(true));
        backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(false); });
        document.addEventListener("keydown", onKey);

        backdrop.appendChild(dialog);
        document.body.appendChild(backdrop);
        ok.focus();
    });
}
