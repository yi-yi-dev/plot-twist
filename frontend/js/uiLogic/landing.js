import { LobbyApi, navigate, takeFlashMessage } from "../core/lobbyApi.js";
import { confirmDialog } from "./dialog.js";
import { showOffErrorMsg } from "./crossDataSetLinksTable.js";
import { airQualityDemoLinks } from "./airQualityDemo.js";

const REFRESH_MS = 3000;

// The demo buttons open the demo's lobby, creating it (with its links) the first time only.
const DEMOS = {
    olympic: { name: "Olympic Demo", links: [] },
    airQuality: { name: "Air Quality Demo", links: airQualityDemoLinks },
};

/**
 * The entrance: presentation and video, the demo buttons and the list of lobbies.
 */
const PERSON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z"/></svg>';

export function initializeLanding(baseUrl) {
    const api = new LobbyApi(baseUrl);
    document.body.classList.add("mode-landing");
    document.body.classList.remove("loading");

    const flash = takeFlashMessage();
    if (flash) showOffErrorMsg(flash);

    for (const [key, demo] of Object.entries(DEMOS)) {
        document.getElementById(`demo-${key}`).addEventListener("click", async (e) => {
            e.currentTarget.disabled = true;
            try {
                const res = await api.createLobby(demo.name, {
                    demoKey: key,
                    links: demo.links.map(link => ({ ...link, state: { ...link.state } })),
                    linksOperator: "And",
                });
                if (!res.ok) throw new Error(res.body?.error ?? `HTTP ${res.status}`);
                navigate({ lobby: res.body.code, demo: key });
            } catch {
                showOffErrorMsg("Could not open the demo: the server is not reachable");
                e.currentTarget.disabled = false;
            }
        });
    }

    const form = document.getElementById("create-lobby-form");
    const input = document.getElementById("create-lobby-name");
    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) {
            input.focus();
            return;
        }
        try {
            const res = await api.createLobby(name);
            if (!res.ok) {
                showOffErrorMsg(res.body?.error ?? "Could not create the lobby");
                return;
            }
            navigate({ lobby: res.body.code });
        } catch {
            showOffErrorMsg("Could not create the lobby: the server is not reachable");
        }
    });

    const refresh = async () => {
        try {
            const res = await api.listLobbies();
            if (res.ok) renderLobbies(res.body, api, refresh);
            setListState(res.ok ? null : "The server answered with an error");
        } catch {
            setListState("The server is not reachable. Retrying…");
        }
    };
    refresh();
    setInterval(() => {
        if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") refresh();
    });
}

function setListState(message) {
    const el = document.getElementById("lobby-list-state");
    el.textContent = message ?? "";
    el.style.display = message ? "block" : "none";
}

function renderLobbies(lobbies, api, refresh) {
    const list = document.getElementById("lobby-list");
    document.getElementById("lobby-count").textContent =
        lobbies.length === 1 ? "1 lobby" : `${lobbies.length} lobbies`;
    list.replaceChildren();

    if (!lobbies.length) {
        const empty = document.createElement("p");
        empty.className = "lobby-list-empty";
        empty.textContent = "No lobbies yet. Create one or open a demo.";
        list.appendChild(empty);
        return;
    }

    for (const lobby of lobbies) {
        const item = document.createElement("div");
        item.className = "lobby-item";

        const head = document.createElement("div");
        head.className = "lobby-item-head";
        const name = document.createElement("span");
        name.className = "lobby-item-name";
        name.textContent = lobby.name;
        name.title = lobby.name;
        head.appendChild(name);
        const people = document.createElement("span");
        people.className = "lobby-people" + (lobby.clients ? "" : " empty");
        people.title = lobby.clients === 0 ? "Nobody here"
            : lobby.clients === 1 ? "1 person here" : `${lobby.clients} people here`;
        people.setAttribute("aria-label", people.title);
        people.innerHTML = PERSON_ICON;
        people.append(String(lobby.clients));
        head.appendChild(people);

        const actions = document.createElement("div");
        actions.className = "lobby-item-actions";
        const enter = document.createElement("button");
        enter.className = "plot-button create-plot-button";
        enter.textContent = "Enter";
        enter.addEventListener("click", () => navigate({ lobby: lobby.code }));
        const del = document.createElement("button");
        del.className = "plot-button cancel-button lobby-delete";
        del.title = "Delete lobby";
        del.setAttribute("aria-label", `Delete lobby ${lobby.name}`);
        const icon = document.createElement("img");
        icon.src = new URL("../../assets/trash_icon.svg", import.meta.url).href;
        icon.alt = "";
        del.appendChild(icon);
        del.addEventListener("click", () => deleteLobby(lobby, api, refresh));
        actions.append(enter, del);

        const dataSets = document.createElement("div");
        dataSets.className = "lobby-item-datasets";
        if (lobby.dataSets.length) {
            for (const ds of lobby.dataSets) {
                const chip = document.createElement("span");
                chip.className = "lobby-chip";
                chip.textContent = ds;
                chip.title = ds;
                dataSets.appendChild(chip);
            }
        } else {
            dataSets.textContent = "No data-sets";
            dataSets.classList.add("none");
        }

        item.append(head, actions, dataSets);
        list.appendChild(item);
    }
}

async function deleteLobby(lobby, api, refresh) {
    const ok = await confirmDialog({
        title: `Delete the lobby “${lobby.name}”?`,
        message: "Its data-sets and links are deleted too. This cannot be undone.",
        confirmLabel: "Delete",
        danger: true,
    });
    if (!ok) return;

    try {
        let res = await api.deleteLobby(lobby.code);
        if (res.status === 409) {
            // Somebody is using it: second confirmation, with the up-to-date count from the server.
            const n = res.body?.clients ?? lobby.clients;
            const really = await confirmDialog({
                title: `“${lobby.name}” is in use`,
                warning: n === 1 ? "1 person is using this lobby right now."
                    : `${n} people are using this lobby right now.`,
                message: "They will be disconnected and sent back to this page. Delete it anyway?",
                confirmLabel: "Delete anyway",
                danger: true,
            });
            if (!really) return;
            res = await api.deleteLobby(lobby.code, true);
        }
        if (!res.ok && res.status !== 404) showOffErrorMsg("Could not delete the lobby");
    } catch {
        showOffErrorMsg("Could not delete the lobby: the server is not reachable");
    }
    refresh();
}
