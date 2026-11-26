import { PlotCoordinator } from "./plotCoordinator.js";
import { refreshLinkWidgetsErrorState, updateCrossDataSetLinkTable } from "../uiLogic/crossDataSetLinksTable.js";
import { adjustBodyStyle } from "../uiLogic/gridUtils.js";

// Waits between reconnection attempts (ms); the last one repeats.
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000];

export class websocketCommunication {
    _plotCoordinatorPerDataSet = [];

    _plotsModules = null;

    _url = null;
    _socket = null;
    _reconnectAttempt = 0;
    _reconnectTimer = null;
    // The addDataSet message of each local data-set: sent again after reconnecting (the server
    // ignores a data-set it already has, and gets it back if it restarted).
    _dataSetMessages = {};

    _localSelectionPerDataset = {};
    _serverSelectionPerDataSet = [];
    _serverCrossSelectionPerDataSet;

    _dataSets = [];

    linkOperator = "And"
    serverCreatedLinks = [
        // {
        //     type: "Direct Link",
        //     id: 1,
        //     state: {
        //         dataSet1: "demo",
        //         dataSet2: null,
        //         inputField: ""
        //     },
        //     isError: true,
        // },
        // {
        //     type: "Bidirectional Link",
        //     id: 2,
        //     state: {
        //             dataSet1: "demo",
        //             dataSet2: "demo",
        //             inputField: ""
        //         },
        //     isError: false,
        // }
    ];

    _dataSetWaiters = [];

    _mergeServerDataSets(serverDataSets) {
        for (const ds of serverDataSets) {
            this._dataSets[ds.name] = { fields: ds.fields, dataSetColorIndex: ds.dataSetColorIndex };
        }
    }

    whenServerHasDataSets(names) {
        return new Promise(resolve => this._dataSetWaiters.push({ names, resolve }));
    }

    _resolveDataSetWaiters(serverDataSets) {
        const known = new Set(serverDataSets.map(ds => ds.name));
        this._dataSetWaiters = this._dataSetWaiters.filter(({ names, resolve }) => {
            if (!names.every(name => known.has(name))) return true;
            resolve();
            return false;
        });
    }

    sendUpdatedLinks(){
        if (!this._socket || this._socket.readyState !== WebSocket.OPEN) return;

        let msg = {
            type: "link",
            links: this.serverCreatedLinks,
            linksOperator: this.linkOperator,
        };

        this._socket.send(JSON.stringify(msg));
    }

    constructor(plots, url) {
        this._plotsModules = plots;
        this._url = url;
    }

    sendSelection(selection, dsName) {
        this._localSelectionPerDataset[dsName] = selection;
        // While disconnected the selection is only kept: it is sent again when reconnecting.
        if (this._socket.readyState === WebSocket.OPEN) this._sendLocalSelection();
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
            if (this._socket.readyState !== WebSocket.CLOSED) return;
            this._connect();
        };
        window.addEventListener("online", reconnectNow);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") reconnectNow();
        });
        document.getElementById("slide-menu-btn").style.display = "flex";
    }

    _connect() {
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
        const url = new URL("ws", this._url);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        this._socket = socket;

        socket.onopen = () => {
            this._reconnectAttempt = 0;
            socket.send(JSON.stringify({ type: "addClient" }));
            for (const msg of Object.values(this._dataSetMessages)) socket.send(JSON.stringify(msg));
            if (Object.keys(this._localSelectionPerDataset).length) this._sendLocalSelection();
        };

        socket.onmessage = ({ data }) => {
            const msg = JSON.parse(data);
            // console.log(`Received ${msg.type}`);
            // console.log(msg);

            if (msg.type === "selection") {
                // console.log(msg.clientsSelections);
                let selection = msg.clientsSelections[0].selectionPerDataSet;
                this._serverSelectionPerDataSet = selection;
                this.updateStateOfPlotCoordinators();
            } else if (msg.type === 'link') {
                this.serverCreatedLinks = msg.links;
                this.linkOperator = msg.linksOperator;
                this._mergeServerDataSets(msg.dataSet);
                // console.log("Received selection");
                // console.log(this._dataSets);
                updateCrossDataSetLinkTable({ eventsCoordinator: this }, false);
            }else if (msg.type === "crossSelection") {
                this._serverCrossSelectionPerDataSet = msg.dataSetCrossSelection;
                // console.log(`Received ${msg.type}`);
                // console.log(this._serverCrossSelectionPerDataSet);
                this.updateStateOfPlotCoordinators()
            }else if (msg.type === "linkUpdate"){
                this.serverCreatedLinks = msg.links;
                this.linkOperator = msg.linksOperator;
                this._mergeServerDataSets(msg.dataSet);
                refreshLinkWidgetsErrorState({ eventsCoordinator: this });
                this._resolveDataSetWaiters(msg.dataSet);
            }
            adjustBodyStyle();
        };

        socket.onclose = (event) => {
            if (socket !== this._socket) return;
            if (event.reason === "Server reset") {
                location.reload();
                return;
            }
            // Reconnect with a growing wait, with some randomness so clients do not all retry at once.
            const delay = RECONNECT_DELAYS_MS[Math.min(this._reconnectAttempt++, RECONNECT_DELAYS_MS.length - 1)];
            this._reconnectTimer = setTimeout(() => this._connect(), delay * (0.75 + Math.random() / 2));
        };
    }

    plotTypes() {
        return this._plotsModules;
    }

    sendDataSetInfo(dataSet, dataSetName) {
        let pc = this.getDataSetPlotCoordinator(dataSetName);

        // Find the current highest dataSetColorIndex
        const currentIndices = Object.values(this._dataSets).map(ds => ds.dataSetColorIndex ?? -1);
        let nextIndex = currentIndices.length ? Math.max(...currentIndices) + 1 : 0;
        this._dataSets[dataSetName] = {
            fields: pc.fields(),
            dataSetColorIndex: nextIndex,
        };

        // Early return for empty dataset (keeps behavior sensible regardless of socket state)
        if (!dataSet.length) {
            this.updateStateOfPlotCoordinators();
            return { columns: [], rows: [] };
        }

        const columns = Object.keys(dataSet[0]);
        const rows = dataSet.map(obj =>
            columns.map(key => (typeof obj[key] === 'number' ? obj[key] : String(obj[key])))
        );

        const msg = {
            type: "addDataSet",
            dataSet: [
                {
                    name: dataSetName,
                    fields: pc.fields(),
                    table: { columns, rows },
                    length: pc.entries().length,
                }
            ],
        };

        this._dataSetMessages[dataSetName] = msg;
        if (this._socket.readyState === WebSocket.OPEN) this._socket.send(JSON.stringify(msg));

        this.updateStateOfPlotCoordinators();
    }

    addDataSet(dataSet, dataSetName, broadcastSelection = true) {
        const existingIndex = this._plotCoordinatorPerDataSet.findIndex(pc => pc.dsName === dataSetName);

        // Create new PlotCoordinator
        const plotCoordinator = new PlotCoordinator();
        plotCoordinator.init(dataSet, dataSetName);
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

        this.sendDataSetInfo(dataSet, dataSetName);
        this.updateStateOfPlotCoordinators();
        updateCrossDataSetLinkTable({ eventsCoordinator: this });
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

            let dataSetColorIndex = this._dataSets[dsName].dataSetColorIndex;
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
                let color = matchingPlot.dataSetColor();
                element.style.borderColor = color;
            }
        }
    }

    getDataSetPlotCoordinator(dataSetName) {
        return this._plotCoordinatorPerDataSet.find(pc => pc.dsName === dataSetName);
    }

    localDataSetNames() {
        return this._plotCoordinatorPerDataSet.map(pc => pc.dsName);
    }

    removeAllPlots() {
        for (let plotCoordinator of this._plotCoordinatorPerDataSet) {
            plotCoordinator.removeAll();
        }
    }
}