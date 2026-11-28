import { scatterPlot } from "./plots/scatterPlot.js";
import { parallelCoordinates } from "./plots/parallelCoordinates.js";
import { histogram } from "./plots/histogram.js";
import { barPlot } from "./plots/barPlot.js";
import { initializeLobby } from "./uiLogic/initUI.js";
import { initializeLanding } from "./uiLogic/landing.js";
import { ejemploTabla } from "./plots/example.js";

function run(){
    let plots = [
        scatterPlot,
        histogram,
        barPlot,
        parallelCoordinates,
        // ejemploTabla
    ];
    // In development the backend runs on port 5226 of the same host. In production it is reached
    // through the web server, under the page's own address (/ws and /api, see DEPLOY.md).
    let url = import.meta.env.DEV
        ? `${location.protocol}//${location.hostname}:5226/`
        : new URL("./", location.href).href;
    const params = new URLSearchParams(location.search);
    const lobby = params.get("lobby");
    if (lobby) initializeLobby(plots, url, lobby, params.get("demo"));
    else initializeLanding(url);
}

run();
