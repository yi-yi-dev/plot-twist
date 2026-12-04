import { colorOfIndex } from "../core/plotCoordinator.js";

const TYPE_LABELS = { numerical: "numerical", categorical: "categorical", mixed: "mixed" };
const TYPE_HINTS = {
    numerical: "Every value is a number",
    categorical: "Every value is text",
    mixed: "Numbers and text mixed: only usable by plots that accept any field",
};

// Which cards had their column list open, so a re-render does not close them.
const openColumns = new Set();

/**
 * The "Data-sets" tab of the side menu: the lobby's data-sets, whether each one is loaded in this
 * view, their columns with the type inferred at upload, and the actions to load or remove them.
 */
export function renderDataSetsPanel(eventsCoordinator) {
    const list = document.getElementById("datasets-list");
    if (!list) return;
    const dataSets = Object.entries(eventsCoordinator._dataSets)
        .sort(([, a], [, b]) => (a.dataSetColorIndex ?? 0) - (b.dataSetColorIndex ?? 0));
    const loaded = new Set(eventsCoordinator.localDataSetNames());

    list.replaceChildren();
    if (!dataSets.length) {
        const empty = document.createElement("p");
        empty.className = "datasets-empty";
        empty.textContent = "This lobby has no data-sets yet. Upload a CSV to start.";
        list.appendChild(empty);
        return;
    }

    for (const [name, meta] of dataSets) {
        const color = colorOfIndex(meta.dataSetColorIndex ?? 0);
        const card = document.createElement("div");
        card.className = "group-wrapper dataset-card";
        card.style.borderColor = color;

        const head = document.createElement("div");
        head.className = "group-deleteBar";
        const title = document.createElement("span");
        title.className = "dataset-card-title";
        const dot = document.createElement("span");
        dot.className = "dataset-dot";
        dot.style.backgroundColor = color;
        const label = document.createElement("span");
        label.className = "dataset-card-name";
        label.textContent = name;
        label.title = name;
        title.append(dot, label);

        const remove = document.createElement("button");
        remove.className = "group-deleteBtn";
        remove.textContent = "Remove";
        remove.title = "Remove this data-set from the lobby, for everyone";
        remove.addEventListener("click", () => eventsCoordinator.removeDataSetFromLobby(name));
        head.append(title, remove);
        card.appendChild(head);

        const fields = meta.fields ?? [];
        const info = document.createElement("div");
        info.className = "dataset-card-meta";
        info.textContent = `${meta.length ?? "?"} rows · ${fields.length} columns`;
        card.appendChild(info);

        if (loaded.has(name)) {
            const state = document.createElement("div");
            state.className = "dataset-loaded";
            state.textContent = "Loaded in your view";
            card.appendChild(state);
        } else {
            const load = document.createElement("button");
            load.className = "plot-button create-plot-button dataset-load-btn";
            load.textContent = "Load in your view";
            load.addEventListener("click", async () => {
                load.disabled = true;
                load.textContent = "Loading…";
                const ok = await eventsCoordinator.loadDataSetFromServer(name);
                if (!ok) {
                    load.disabled = false;
                    load.textContent = "Load in your view";
                }
            });
            card.appendChild(load);
        }

        const details = document.createElement("details");
        details.className = "dataset-columns";
        details.open = openColumns.has(name);
        details.addEventListener("toggle", () => {
            if (details.open) openColumns.add(name); else openColumns.delete(name);
        });
        const summary = document.createElement("summary");
        summary.textContent = "Columns";
        details.appendChild(summary);
        const table = document.createElement("div");
        table.className = "dataset-columns-list";
        for (const field of fields) {
            const type = meta.columnTypes?.[field];
            const row = document.createElement("div");
            row.className = "dataset-column";
            const fieldName = document.createElement("span");
            fieldName.textContent = field;
            fieldName.title = field;
            const tag = document.createElement("span");
            tag.className = `type-tag type-${type ?? "unknown"}`;
            tag.textContent = TYPE_LABELS[type] ?? "unknown";
            tag.title = TYPE_HINTS[type] ?? "";
            row.append(fieldName, tag);
            table.appendChild(row);
        }
        details.appendChild(table);
        card.appendChild(details);

        list.appendChild(card);
    }
}
