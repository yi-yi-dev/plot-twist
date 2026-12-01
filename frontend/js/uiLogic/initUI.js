import { csvParse } from "d3";
import { initTopBarScroll, initSideMenu, initToolbarMore } from "./topBarScroll.js";
import { demoData, demoLayout } from "./demoLayout.js";
import { airQualityDemoDataSets, airQualityDemoLayout } from "./airQualityDemo.js";
import { showOffErrorMsg } from "./crossDataSetLinksTable.js";
import { renderDataSetsPanel } from "./dataSetsPanel.js";
import {
    adjustBodyStyle,
    createEmptyGrid,
    createEmptyGridCell,
    getGridDimensions,
    getGridElementsInfo,
    loadLayout,
} from "./gridUtils.js";
import { websocketCommunication } from "../core/websocketCommunication.js";
import { LobbyApi, navigate, takeFlashMessage } from "../core/lobbyApi.js";

// What each demo button loads in the demo's lobby (its links are created with the lobby).
const DEMO_CONTENT = {
    olympic: () => ({ dataSets: [{ name: "demo", data: demoData }], layout: demoLayout }),
    airQuality: () => ({
        dataSets: airQualityDemoDataSets.map(({ name, csv }) => ({ name, data: csvParse(csv) })),
        layout: airQualityDemoLayout,
    }),
};

/**
 * Initializes the view of one lobby. The view starts with an empty grid and no data-sets loaded:
 * each person loads the lobby's data-sets they want (or uploads new ones).
 */
export async function initializeLobby(plots, baseUrl, lobbyCode, demoKey) {
    document.body.classList.add("mode-lobby");
    const api = new LobbyApi(baseUrl);
    const eventsCoordinator = new websocketCommunication(plots, baseUrl, lobbyCode, api);
    const websocketCommunicationRef = { eventsCoordinator };

    const flash = takeFlashMessage();
    if (flash) showOffErrorMsg(flash);

    let lobby = null;
    try {
        const res = await api.getLobby(lobbyCode);
        if (res.status === 404) {
            navigate({ flash: "That lobby does not exist (anymore)" });
            return;
        }
        lobby = res.body;
    } catch {
        // The server is not reachable right now: the WebSocket keeps retrying.
    }

    initLobbyBadge(lobby?.name ?? lobbyCode, lobbyCode);
    initTopBarScroll();
    initSideMenu();
    initToolbarMore();
    initMenuTabs();
    initExportLayout();
    initLoadLayout(websocketCommunicationRef);
    initGridResizing(websocketCommunicationRef);
    initLoadCsv(websocketCommunicationRef);
    createEmptyGrid(websocketCommunicationRef);
    renderDataSetsPanel(eventsCoordinator);
    eventsCoordinator.createWebSocketConnection();
    document.body.classList.remove("loading");

    if (demoKey && DEMO_CONTENT[demoKey]) await loadDemo(websocketCommunicationRef, DEMO_CONTENT[demoKey]());
}

/** Lobby name, "copy link" and "leave" in the top bar. */
function initLobbyBadge(name, code) {
    document.getElementById("lobby-name").textContent = name;
    document.getElementById("lobby-name").title = name;
    document.title = `${name} · PlotTwist`;

    document.getElementById("copy-lobby-link").addEventListener("click", async () => {
        const link = `${location.origin}${location.pathname}?lobby=${encodeURIComponent(code)}`;
        if (await copyText(link)) showOffErrorMsg("Lobby link copied", "info");
        else window.prompt("Copy the lobby link:", link);
    });
    document.getElementById("leave-lobby").addEventListener("click", () => navigate());
}

/** navigator.clipboard only exists on https or localhost; the site is http, so fall back. */
async function copyText(text) {
    if (window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
}

/** The "Links" / "Data-sets" tabs of the side menu. */
function initMenuTabs() {
    const tabs = document.querySelectorAll(".menu-tabs button");
    tabs.forEach(tab => tab.addEventListener("click", () => {
        tabs.forEach(t => t.classList.toggle("active", t === tab));
        document.querySelectorAll(".menu-pane").forEach(pane =>
            pane.classList.toggle("active", pane.id === `${tab.dataset.tab}-pane`));
    }));
}

/** Uploads the demo's data-sets (the server keeps one copy) and shows its layout. */
async function loadDemo(eventsCoordinatorRef, { dataSets, layout }) {
    for (const { name, data } of dataSets) {
        await eventsCoordinatorRef.eventsCoordinator.uploadAndAddDataSet(data, name);
    }
    loadLayout(layout, eventsCoordinatorRef);
    adjustBodyStyle();
    // The link people share should not load the demo layout again.
    const params = new URLSearchParams(location.search);
    params.delete("demo");
    history.replaceState(null, "", `${location.pathname}?${params}`);
}

/**
 * initializes the export layout to file button functionality
 */
export function initExportLayout() {

    function exportLayout() {
        let gridSize = getGridDimensions();

        const gridData = getGridElementsInfo();
        const jsonString = JSON.stringify([gridSize, gridData], null, 2);

        const blob = new Blob([jsonString], { type: "application/json" });
        const url = URL.createObjectURL(blob);

        // Create a temporary anchor element to trigger the download
        const a = document.createElement("a");
        a.href = url;
        a.download = "layout.json";
        a.click();

        URL.revokeObjectURL(url);
    }

    document
        .getElementById("exportLayoutButton")
        .addEventListener("click", exportLayout);
}

/**
 * initializes the restore layout from file button functionality
 */
export function initLoadLayout(eventsCoordinatorRef) {
    const fileInput = document.getElementById("layoutInput");

    fileInput.addEventListener("change", () => {
        const file = fileInput.files[0];

        if (file) {
            const reader = new FileReader();

            reader.onload = (event) => {
                let parsedData;
                try {
                    parsedData = JSON.parse(event.target.result);
                } catch (error) {
                    console.error("Error parsing JSON:", error);
                    alert(
                        "Invalid JSON file. Please select a valid JSON file.",
                    );
                }

                const container = document.getElementById("plotsContainer");

                while (container.firstChild) {
                    container.removeChild(container.firstChild);
                }

                eventsCoordinatorRef.eventsCoordinator.removeAllPlots();

                loadLayout(parsedData, eventsCoordinatorRef);
                adjustBodyStyle();
            };

            reader.readAsText(file);
        }
    });
}

/**
 * initializes the buttons responsible for adding columns and rows to the grid
 */
export function initGridResizing(eventsCoordinatorRef) {
    let containerId = "plotsContainer";

    window.addEventListener("resize", function() {
        adjustBodyStyle();
    });

    document.getElementById("col").addEventListener("click", function() {
        let grid = getGridDimensions();

        grid.col++;
        const container = document.getElementById(containerId);

        container.style.gridTemplateColumns = `repeat(${grid.col}, 350px)`;
        container.style.gridTemplateRows = `repeat(${grid.row}, 350px)`;

        for (let i = 1; i <= grid.row; i++) {
            createEmptyGridCell( { col: grid.col, row: i }, eventsCoordinatorRef);
        }
        adjustBodyStyle();
    });

    document.getElementById("row").addEventListener("click", function() {
        let grid = getGridDimensions();

        grid.row++;
        const container = document.getElementById(containerId);

        container.style.gridTemplateColumns = `repeat(${grid.col}, 350px)`;
        container.style.gridTemplateRows = `repeat(${grid.row}, 350px)`;

        for (let i = 1; i <= grid.col; i++) {
            createEmptyGridCell({ col: i, row: grid.row }, eventsCoordinatorRef);
        }
        adjustBodyStyle();
    });
}

/**
 * Both upload buttons (top bar and data-sets tab): parse the CSV, upload it to the lobby and
 * load it in this view.
 */
export function initLoadCsv(eventsCoordinatorRef) {
    for (const id of ["fileInput", "fileInputPanel"]) {
        const fileInput = document.getElementById(id);
        fileInput.addEventListener("change", () => {
            const file = fileInput.files[0];
            fileInput.value = "";
            if (!file) return;

            const reader = new FileReader();
            reader.onload = async (event) => {
                let data;
                try {
                    data = csvParse(event.target.result.toString());
                } catch {
                    showOffErrorMsg(`"${file.name}" is not a valid CSV file`);
                    return;
                }
                await eventsCoordinatorRef.eventsCoordinator.uploadAndAddDataSet(data, file.name);
                adjustBodyStyle();
            };
            reader.onerror = () => showOffErrorMsg(`Could not read "${file.name}"`);
            reader.readAsText(file);
        });
    }
}
