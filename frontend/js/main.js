import { scatterPlot } from "./plots/scatterPlot.js";
import { parallelCoordinates } from "./plots/parallelCoordinates.js";
import { histogram } from "./plots/histogram.js";
import { barPlot } from "./plots/barPlot.js";
import { initializeUI } from "./uiLogic/initUI.js";
import { ejemploTabla } from "./plots/example.js";

function run(){
    let plots = [
        scatterPlot,
        histogram,
        barPlot,
        parallelCoordinates,
        // ejemploTabla
    ];
    let ip = window.location.hostname;
    let url = `${ip}:5226/`;
    initializeUI(plots, url);
}

run();

