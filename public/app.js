document.addEventListener("DOMContentLoaded", () => {
    const COLUMNS = ["todo", "doing", "done"];

    const form = document.getElementById("create-form");
    const taskInput = document.getElementById("task-input");
    const createBtn = document.getElementById("create-btn");
    const feedbackBanner = document.getElementById("feedback-banner");
    const statusDot = document.getElementById("status-dot");
    const connectionStatus = document.getElementById("connection-status");
    const onlineCountEl = document.getElementById("online-count");

    let socket = null;
    let reconnectTimer = null;
    let isConnected = false;
    let currentVersion = 0;

    function showFeedback(message) {
        feedbackBanner.textContent = message;
        feedbackBanner.classList.remove("hidden");
    }

    function clearFeedback() {
        feedbackBanner.textContent = "";
        feedbackBanner.classList.add("hidden");
    }

    function setConnectionUI(state, text) {
        isConnected = state === "connected";
        statusDot.className = `dot ${state}`;
        connectionStatus.textContent = text;
        createBtn.disabled = !isConnected;
    }

    function getColumnContainer(column) {
        if (!COLUMNS.includes(column)) return null;
        return document.querySelector(`[data-spalte="${column}"].karten`);
    }

    function updateCounters() {
        for (const col of COLUMNS) {
            const container = getColumnContainer(col);
            const badge = document.querySelector(`[data-count="${col}"]`);
            if (container && badge) {
                badge.textContent = String(container.children.length);
            }
        }
    }

    function getAdjacentColumn(currentColumn, direction) {
        const index = COLUMNS.indexOf(currentColumn);
        if (index === -1) return null;
        const nextIndex = direction === "left" ? index - 1 : index + 1;
        return COLUMNS[nextIndex] ?? null;
    }

    function syncCardButtons(card, column) {
        const leftBtn = card.querySelector('[data-action="left"]');
        const rightBtn = card.querySelector('[data-action="right"]');
        const index = COLUMNS.indexOf(column);

        if (leftBtn) {
            leftBtn.disabled = index <= 0;
        }
        if (rightBtn) {
            rightBtn.disabled = index === -1 || index >= COLUMNS.length - 1;
        }
    }

    function createCardElement(task) {
        const card = document.createElement("div");
        card.className = "card";
        card.dataset.id = String(task.id);

        const titleEl = document.createElement("p");
        titleEl.className = "card-title";
        titleEl.textContent = task.title;

        const actionsEl = document.createElement("div");
        actionsEl.className = "card-actions";

        const leftBtn = document.createElement("button");
        leftBtn.type = "button";
        leftBtn.className = "btn action-btn";
        leftBtn.dataset.action = "left";
        leftBtn.title = "Nach links verschieben";
        leftBtn.setAttribute("aria-label", "Nach links verschieben");
        leftBtn.textContent = "←";

        const rightBtn = document.createElement("button");
        rightBtn.type = "button";
        rightBtn.className = "btn action-btn";
        rightBtn.dataset.action = "right";
        rightBtn.title = "Nach rechts verschieben";
        rightBtn.setAttribute("aria-label", "Nach rechts verschieben");
        rightBtn.textContent = "→";

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "btn action-btn delete-btn";
        deleteBtn.dataset.action = "delete";
        deleteBtn.title = "Aufgabe löschen";
        deleteBtn.setAttribute("aria-label", "Aufgabe löschen");
        deleteBtn.textContent = "✕";

        actionsEl.append(leftBtn, rightBtn, deleteBtn);
        card.append(titleEl, actionsEl);
        syncCardButtons(card, task.column);

        return card;
    }

    function clearAllColumns() {
        for (const col of COLUMNS) {
            const container = getColumnContainer(col);
            if (container) {
                container.innerHTML = "";
            }
        }
    }

    function zeigeAlle(tasks) {
        clearAllColumns();
        if (!Array.isArray(tasks)) {
            updateCounters();
            return;
        }
        for (const task of tasks) {
            const container = getColumnContainer(task.column);
            if (!container) continue;
            const existing = document.querySelector(`.card[data-id="${CSS.escape(String(task.id))}"]`);
            if (existing) {
                existing.remove();
            }
            container.append(createCardElement(task));
        }
        updateCounters();
    }

    function hinzufuegen(task) {
        if (!task || task.id === undefined || !task.title) return;
        const targetCol = COLUMNS.includes(task.column) ? task.column : "todo";
        const container = getColumnContainer(targetCol);
        if (!container) return;

        const existing = document.querySelector(`.card[data-id="${CSS.escape(String(task.id))}"]`);
        if (existing) {
            existing.remove();
        }

        container.append(createCardElement(task));
        updateCounters();
    }

    function verschiebe(id, column) {
        const card = document.querySelector(`.card[data-id="${CSS.escape(String(id))}"]`);
        const targetContainer = getColumnContainer(column);
        if (!card || !targetContainer) return;

        targetContainer.append(card);
        syncCardButtons(card, column);
        updateCounters();
    }

    function loesche(id) {
        const card = document.querySelector(`.card[data-id="${CSS.escape(String(id))}"]`);
        if (!card) return;
        card.remove();
        updateCounters();
    }

    function sendCommand(payload) {
        if (!socket || socket.readyState !== WebSocket.OPEN) {
            showFeedback("Keine Verbindung zum Server. Bitte warten Sie auf die Neuverbindung.");
            return false;
        }
        socket.send(JSON.stringify(payload));
        return true;
    }

    function handleServerMessage(rawData) {
        let msg;
        try {
            msg = JSON.parse(rawData);
        } catch {
            return;
        }

        if (!msg || typeof msg.cmd !== "string") return;

        if (typeof msg.version === "number") {
            currentVersion = msg.version;
        }

        switch (msg.cmd) {
            case "init":
                clearFeedback();
                zeigeAlle(msg.tasks);
                break;

            case "created":
                clearFeedback();
                hinzufuegen(msg.task);
                break;

            case "moved":
                clearFeedback();
                verschiebe(msg.id, msg.column);
                break;

            case "deleted":
                clearFeedback();
                loesche(msg.id);
                break;

            case "online":
                if (typeof msg.count === "number") {
                    onlineCountEl.textContent = `${msg.count} online`;
                }
                break;

            case "error":
                showFeedback(msg.message || "Der Server hat die Aktion abgelehnt.");
                break;

            default:
                break;
        }
    }

    function connectWebSocket() {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const wsUrl = `${protocol}//${window.location.host}/ws`;

        setConnectionUI("reconnecting", "Verbindung wird aufgebaut...");
        socket = new WebSocket(wsUrl);

        socket.addEventListener("open", () => {
            clearFeedback();
            setConnectionUI("connected", "verbunden");
        });

        socket.addEventListener("message", (event) => {
            handleServerMessage(event.data);
        });

        socket.addEventListener("close", () => {
            setConnectionUI("reconnecting", "Verbindung getrennt – Neuverbindung...");
            reconnectTimer = setTimeout(connectWebSocket, 2000);
        });

        socket.addEventListener("error", () => {
            setConnectionUI("reconnecting", "Verbindungsfehler – Neuverbindung...");
        });
    }

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        clearFeedback();

        const title = taskInput.value.trim();
        if (!title) {
            showFeedback("Bitte geben Sie einen Aufgabentitel ein.");
            taskInput.focus();
            return;
        }

        const sent = sendCommand({ cmd: "create", title });
        if (sent) {
            taskInput.value = "";
            taskInput.focus();
        }
    });

    document.querySelector(".board").addEventListener("click", (event) => {
        const btn = event.target.closest("button[data-action]");
        if (!btn) return;

        const card = btn.closest(".card");
        const columnEl = btn.closest("[data-spalte]");
        if (!card || !columnEl) return;

        const rawId = card.dataset.id;
        const numericId = Number(rawId);
        const id = Number.isInteger(numericId) && String(numericId) === rawId ? numericId : rawId;
        const currentColumn = columnEl.dataset.spalte;
        const action = btn.dataset.action;

        clearFeedback();

        if (action === "delete") {
            sendCommand({ cmd: "delete", id });
            return;
        }

        if (action === "left" || action === "right") {
            const targetColumn = getAdjacentColumn(currentColumn, action);
            if (targetColumn) {
                sendCommand({ cmd: "move", id, column: targetColumn });
            }
        }
    });

    setConnectionUI("disconnected", "Verbindung wird aufgebaut...");
    updateCounters();
    connectWebSocket();
});