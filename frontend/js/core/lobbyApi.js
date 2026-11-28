/**
 * HTTP calls to the backend's lobby API. The WebSocket carries only the real-time traffic.
 * Every call resolves to { ok, status, body } and rejects only when the server is unreachable.
 */
export class LobbyApi {
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
    }

    async _fetch(path, options) {
        const res = await fetch(`${this.baseUrl}api/${path}`, options);
        const body = await res.json().catch(() => null); // 204 or not JSON
        return { ok: res.ok, status: res.status, body };
    }

    listLobbies() {
        return this._fetch("lobbies");
    }

    getLobby(code) {
        return this._fetch(`lobbies/${encodeURIComponent(code)}`);
    }

    /** demo = { demoKey, links, linksOperator } for the demo lobbies (the server reuses an existing one). */
    createLobby(name, demo = null) {
        return this._fetch("lobbies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, ...demo }),
        });
    }

    deleteLobby(code, force = false) {
        return this._fetch(`lobbies/${encodeURIComponent(code)}${force ? "?force=true" : ""}`, { method: "DELETE" });
    }

    uploadDataSet(code, body, headers) {
        return this._fetch(`lobbies/${encodeURIComponent(code)}/datasets`, { method: "POST", headers, body });
    }

    getDataSet(code, name) {
        return this._fetch(`lobbies/${encodeURIComponent(code)}/datasets/${encodeURIComponent(name)}`);
    }

    removeDataSet(code, name) {
        return this._fetch(`lobbies/${encodeURIComponent(code)}/datasets/${encodeURIComponent(name)}`, { method: "DELETE" });
    }
}

/** Goes to the lobby list, or to a lobby. A flash message is shown once on the next page. */
export function navigate({ lobby = null, demo = null, flash = null } = {}) {
    if (flash) sessionStorage.setItem("plottwist.flash", flash);
    const params = new URLSearchParams();
    if (lobby) params.set("lobby", lobby);
    if (demo) params.set("demo", demo);
    location.href = location.pathname + (lobby ? `?${params}` : "");
}

export function takeFlashMessage() {
    const msg = sessionStorage.getItem("plottwist.flash");
    sessionStorage.removeItem("plottwist.flash");
    return msg;
}
