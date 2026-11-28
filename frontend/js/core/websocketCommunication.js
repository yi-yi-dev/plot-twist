import { PlotCoordinator, inferColumnType } from "./plotCoordinator.js";
import { refreshLinkWidgetsErrorState, updateCrossDataSetLinkTable } from "../uiLogic/crossDataSetLinksTable.js";
import { adjustBodyStyle, replacePlotsOfRemovedDataSet } from "../uiLogic/gridUtils.js";
import { showOffErrorMsg } from "../uiLogic/crossDataSetLinksTable.js";
import { renderDataSetsPanel } from "../uiLogic/dataSetsPanel.js";
import { confirmDialog } from "../uiLogic/dialog.js";
import { navigate } from "./lobbyApi.js";

// Waits between reconnection attempts (ms); the last one repeats.
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000];
// WebSocket close codes sent by the server (see LobbyApi.cs)
const CLOSE_LOBBY_NOT_FOUND = 4404;
const CLOSE_LOBBY_DELETED = 4410;

export class websocketCommunication {
    _plotCoordinatorPerDataSet = [];

    _plotsModules = null;

    _baseUrl = null;
    _api = null;
    lobbyCode = null;
    _socket = null;
    _reconnectAttempt = 0;
    _reconnectTimer = null;
    _leaving = false;

    _localSelectionPerDataset = {};
    _serverSelectionPerDataSet = [];
    _serverCrossSelectionPerDataSet;

    // The lobby's data-sets, as the server reports them: name -> {fields, dataSetColorIndex, columnTypes, length}
    _dataSets = {};

    linkOperator = "And"
    serverCreatedLinks = [];

    // The server's list is the truth: data-sets removed from the lobby disappear from it.
    _mergeServerDataSets(serverDataSets) {
        this._dataSets = {};
        for (const ds of serverDataSets) {
            this._dataSets[ds.name] = {
                fields: ds.fields,
                dataSetColorIndex: ds.dataSetColorIndex,
                columnTypes: ds.columnTypes,
                length: ds.length,
            };
        }
        renderDataSetsPanel(this);
    }

    _isOpen() {
        return this._socket && this._socket.readyState === WebSocket.OPEN;
    }

    sendUpdatedLinks(){
        if (!this._isOpen()) {
            showOffErrorMsg("Not connected to the server: the link change was not sent");
            return;
        }

        let msg = {
            type: "link",
            links: this.serverCreatedLinks,
            linksOperator: this.linkOperator,
        };

        this._socket.send(JSON.stringify(msg));
    }

    constructor(plots, baseUrl, lobbyCode, api) {
        this._plotsModules = plots;
        this._baseUrl = baseUrl;
        this.lobbyCode = lobbyCode;
        this._api = api;
    }

    sendSelection(selection, dsName) {
        this._localSelectionPerDataset[dsName] = selection;
        // While disconnected the selection is only kept: it is sent again when reconnecting.
        if (this._isOpen()) this._sendLocalSelection();
    }

    // Sends the whole local selection. It is a full state, so sending it again is harmless.
    _sendLocalSelection() {
        let msg = {
            type: "selection",
            clientsSelections: [
                {
                    debugTimeSent: Date.now(),
                    selectionPerDataSet: Object.entries(this._localSelectionPerDataset).map(
                        ([dataSetName, indexesSelected]) => ({ dataSetName, indexesSelected })
                    ),
                },
            ],
        };
        this._socket.send(JSON.stringify(msg));
    }

    createWebSocketConnection() {
        this._connect();

        // Reconnect right away when the network comes back or the tab is shown again.
        const reconnectNow = () => {
            if (this._leaving || this._socket.readyState !== WebSocket.CLOSED) return;
            this._connect();
        };
        window.addEventListener("online", reconnectNow);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") reconnectNow();
        });
    }

    _connect() {
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
        const url = new URL(`ws?lobby=${encodeURIComponent(this.lobbyCode)}`, this._baseUrl);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        this._socket = socket;

        socket.onopen = () => {
            this._reconnectAttempt = 0;
            socket.send(JSON.stringify({ type: "addClient" }));
            if (Object.keys(this._localSelectionPerDataset).length) this._sendLocalSelection();
        };

        socket.onmessage = ({ data }) => {
            const msg = JSON.parse(data);

            if (msg.type === "selection") {
                let selection = msg.clientsSelections[0].selectionPerDataSet;
                this._serverSelectionPerDataSet = selection;
                this.updateStateOfPlotCoordinators();
            } else if (msg.type === 'link') {
                this.serverCreatedLinks = msg.links;
                this.linkOperator = msg.linksOperator;
                this._mergeServerDataSets(msg.dataSet);
                updateCrossDataSetLinkTable({ eventsCoordinator: this }, false);
                this.updateStateOfPlotCoordinators();
            }else if (msg.type === "crossSelection") {
                this._serverCrossSelectionPerDataSet = msg.dataSetCrossSelection;
                this.updateStateOfPlotCoordinators()
            }else if (msg.type === "linkUpdate"){
                this.serverCreatedLinks = msg.links;
                this.linkOperator = msg.linksOperator;
                this._mergeServerDataSets(msg.dataSet);
                refreshLinkWidgetsErrorState({ eventsCoordinator: this });
            } else if (msg.type === "dataSetRemoved") {
                this._onDataSetRemoved(msg.removedDataSet);
            }
            adjustBodyStyle();
        };

        socket.onclose = (event) => {
            if (socket !== this._socket || this._leaving) return;
            if (event.code === CLOSE_LOBBY_DELETED) return this._leave("This lobby was deleted");
            // Lobbies live in the server's memory: after a restart they are gone.
            if (event.code === CLOSE_LOBBY_NOT_FOUND) return this._leave("This lobby no longer exists");

            // Reconnect with a growing wait, with some randomness so clients do not all retry at once.
            const delay = RECONNECT_DELAYS_MS[Math.min(this._reconnectAttempt++, RECONNECT_DELAYS_MS.length - 1)];
            this._reconnectTimer = setTimeout(() => this._connect(), delay * (0.75 + Math.random() / 2));
        };
    }

    _leave(message) {
        this._leaving = true;
        navigate({ flash: message });
    }

    plotTypes() {
        return this._plotsModules;
    }

    /**
     * Uploads a data-set to the lobby (over HTTP, gzip-compressed) and loads it in this view.
     * The server keeps the existing one if it is the same file, and renames a different file with
     * the same name ("x (2).csv").
     */
    async uploadAndAddDataSet(entries, requestedName) {
        if (!entries.length) {
            showOffErrorMsg(`"${requestedName}" has no rows`);
            return;
        }
        const columns = Object.keys(entries[0]);
        const rows = entries.map(obj =>
            columns.map(key => (typeof obj[key] === 'number' ? obj[key] : String(obj[key])))
        );
        const json = JSON.stringify({
            name: requestedName,
            fields: columns,
            columnTypes: Object.fromEntries(columns.map(c => [c, inferColumnType(entries, c)])),
            table: { columns, rows },
            length: entries.length,
        });
        const body = await new Response(
            new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))
        ).arrayBuffer();

        let res;
        try {
            res = await this._api.uploadDataSet(this.lobbyCode, body,
                { "Content-Type": "application/json", "Content-Encoding": "gzip" });
        } catch {
            showOffErrorMsg(`Could not upload "${requestedName}": the server is not reachable`);
            return;
        }
        if (!res.ok) {
            showOffErrorMsg(`Could not upload "${requestedName}": ${res.body?.error ?? `error ${res.status}`}`);
            return;
        }
        const meta = res.body.dataSet;
        if (meta.name !== requestedName) {
            showOffErrorMsg(`A different "${requestedName}" is already in the lobby: this one was added as "${meta.name}"`, "info");
        }
        if (!this.getDataSetPlotCoordinator(meta.name)) this.addDataSet(entries, meta.name, meta);
    }

    /** Downloads a data-set of the lobby and loads it in this view. Returns true on success. */
    async loadDataSetFromServer(name) {
        let res;
        try {
            res = await this._api.getDataSet(this.lobbyCode, name);
        } catch {
            showOffErrorMsg(`Could not load "${name}": the server is not reachable`);
            return false;
        }
        if (!res.ok) {
            showOffErrorMsg(`Could not load "${name}"`);
            return false;
        }
        const columns = res.body.table.columns;
        const entries = res.body.table.rows.map(row =>
            Object.fromEntries(columns.map((column, i) => [column, row[i]]))
        );
        entries.columns = columns; // same shape as d3.csvParse's output
        if (!this.getDataSetPlotCoordinator(name)) this.addDataSet(entries, name, res.body);
        return true;
    }

    /** Asks for confirmation and removes a data-set from the lobby, for everyone. */
    async removeDataSetFromLobby(name) {
        const ok = await confirmDialog({
            title: `Remove “${name}” from the lobby?`,
            message: "It is removed for everyone in the lobby. Its plots are replaced by a notice"
                + " and the links that use it are left with that data-set empty.",
            confirmLabel: "Remove",
            danger: true,
        });
        if (!ok) return;
        try {
            const res = await this._api.removeDataSet(this.lobbyCode, name);
            if (!res.ok) showOffErrorMsg(`Could not remove "${name}"`);
        } catch {
            showOffErrorMsg(`Could not remove "${name}": the server is not reachable`);
        }
        // The rest happens when the server's "dataSetRemoved" message arrives.
    }

    _onDataSetRemoved(name) {
        replacePlotsOfRemovedDataSet(name);
        this._plotCoordinatorPerDataSet = this._plotCoordinatorPerDataSet.filter(pc => pc.dsName !== name);
        delete this._dataSets[name];
        if (name in this._localSelectionPerDataset) {
            delete this._localSelectionPerDataset[name];
            if (this._isOpen()) this._sendLocalSelection();
        }
        renderDataSetsPanel(this);
    }

    /** Loads a data-set in this view. meta is the server's description of it. */
    addDataSet(dataSet, dataSetName, meta, broadcastSelection = true) {
        this._dataSets[dataSetName] = {
            fields: meta.fields,
            dataSetColorIndex: meta.dataSetColorIndex,
            columnTypes: meta.columnTypes,
            length: meta.length,
        };
        const existingIndex = this._plotCoordinatorPerDataSet.findIndex(pc => pc.dsName === dataSetName);

        // Create new PlotCoordinator
        const plotCoordinator = new PlotCoordinator();
        plotCoordinator.init(dataSet, dataSetName, meta.columnTypes);
        if(broadcastSelection){
            plotCoordinator.onSelectionDo((selection, name) => {
                this.sendSelection(selection, name);
            });
        }

        // Replace if exists, otherwise unshift
        if (existingIndex !== -1) {
            this._plotCoordinatorPerDataSet[existingIndex] = plotCoordinator;
        } else {
            this._plotCoordinatorPerDataSet.unshift(plotCoordinator);
        }

        this.updateStateOfPlotCoordinators();
        updateCrossDataSetLinkTable({ eventsCoordinator: this }, false);
        renderDataSetsPanel(this);
    }

    updateStateOfPlotCoordinators() {
        for (let plotCoordinator of this._plotCoordinatorPerDataSet) {
            let dsName = plotCoordinator.dsName;
            let dsServerSelection;
            for (let ds of this._serverSelectionPerDataSet) {
                if (ds.dataSetName === dsName) {
                    dsServerSelection = ds;
                    break;
                }
            }
            let indexesSelected = dsServerSelection ? dsServerSelection.indexesSelected : Array(plotCoordinator.entries().length).fill(true);

            if(this._serverCrossSelectionPerDataSet){
                let selectedBy = this._serverCrossSelectionPerDataSet.find(item => item["DataSet"] === dsName);
                if(this._serverCrossSelectionPerDataSet && selectedBy){
                    selectedBy = selectedBy["SelectedByIds"];
                    plotCoordinator.updateCrossSelection(selectedBy);
                }
            }

            let dataSetColorIndex = this._dataSets[dsName]?.dataSetColorIndex ?? 0;
            plotCoordinator.updateDefaultColor(dataSetColorIndex);
            const colorsPerDataSet = Object.fromEntries(
                Object.entries(this._dataSets).map(([name, value]) => [name, value.dataSetColorIndex])
            );
            plotCoordinator.updateDataSetsColors(colorsPerDataSet);
            let newSelection = {type: "index", indexes: indexesSelected};
            plotCoordinator.throttledUpdatePlotsView(0, [newSelection]);
        }

        const container = document.getElementById("plotsContainer");
        const elements = container.getElementsByClassName("plotAndDeleteButton-container");
        for (const element of elements) {
            const jsonData = JSON.parse(element.getAttribute("data-json"));
            let dataSet = jsonData.dataSet;
            if(dataSet){
                const matchingPlot = this._plotCoordinatorPerDataSet.find(p => p.dsName === dataSet);
                if (matchingPlot) element.style.borderColor = matchingPlot.dataSetColor();
            }
        }
    }

    getDataSetPlotCoordinator(dataSetName) {
        return this._plotCoordinatorPerDataSet.find(pc => pc.dsName === dataSetName);
    }

    localDataSetNames() {
        return this._plotCoordinatorPerDataSet.map(pc => pc.dsName);
    }

    /** Every data-set of the lobby, loaded in this view or not. */
    lobbyDataSetNames() {
        return Object.keys(this._dataSets);
    }

    removeAllPlots() {
        for (let plotCoordinator of this._plotCoordinatorPerDataSet) {
            plotCoordinator.removeAll();
        }
    }
}
