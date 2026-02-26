/**
 * agentgateway dashboard - client-side JavaScript
 * Connects via WebSocket for real-time agent fleet monitoring.
 */

(function () {
  "use strict";

  // DOM elements
  const connectionStatus = document.getElementById("connection-status");
  const uptimeEl = document.getElementById("uptime");
  const totalAgentsEl = document.getElementById("total-agents");
  const activeAgentsEl = document.getElementById("active-agents");
  const pausedAgentsEl = document.getElementById("paused-agents");
  const totalCostEl = document.getElementById("total-cost");
  const agentTableBody = document.getElementById("agent-table-body");
  const logContainer = document.getElementById("log-container");

  let ws = null;
  let reconnectTimer = null;
  const MAX_LOG_ENTRIES = 200;
  let logEntries = [];

  // -- WebSocket connection --

  function connect() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = protocol + "//" + window.location.host;

    ws = new WebSocket(url);

    ws.onopen = function () {
      setConnectionStatus(true);
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    ws.onmessage = function (event) {
      try {
        var message = JSON.parse(event.data);
        handleMessage(message);
      } catch (e) {
        console.error("Failed to parse message:", e);
      }
    };

    ws.onclose = function () {
      setConnectionStatus(false);
      scheduleReconnect();
    };

    ws.onerror = function () {
      setConnectionStatus(false);
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, 2000);
  }

  function setConnectionStatus(connected) {
    if (connected) {
      connectionStatus.textContent = "connected";
      connectionStatus.className = "status-badge status-connected";
    } else {
      connectionStatus.textContent = "disconnected";
      connectionStatus.className = "status-badge status-disconnected";
    }
  }

  // -- Message handling --

  function handleMessage(message) {
    switch (message.type) {
      case "status":
        updateStatus(message.data);
        break;
      case "request":
        addLogEntry(message.data);
        break;
      case "agentPaused":
        addSystemLog("Agent " + message.data.agentId + " paused: " + message.data.reason);
        break;
      case "agentResumed":
        addSystemLog("Agent " + message.data.agentId + " resumed");
        break;
    }
  }

  // -- Status updates --

  function updateStatus(data) {
    // Update uptime
    uptimeEl.textContent = formatUptime(data.uptime);

    // Update total cost
    totalCostEl.textContent = "$" + data.totalCost.toFixed(4);

    var agents = data.agents || {};
    var agentIds = Object.keys(agents);

    // Update summary cards
    totalAgentsEl.textContent = agentIds.length;
    var active = 0;
    var paused = 0;
    agentIds.forEach(function (id) {
      if (agents[id].status === "active") active++;
      if (agents[id].status === "paused") paused++;
    });
    activeAgentsEl.textContent = active;
    pausedAgentsEl.textContent = paused;

    // Update agent table
    if (agentIds.length === 0) {
      agentTableBody.innerHTML =
        '<tr><td colspan="10" class="empty-state">No agents configured.</td></tr>';
      return;
    }

    var rows = "";
    agentIds.forEach(function (id) {
      var agent = agents[id];
      rows += renderAgentRow(id, agent);
    });
    agentTableBody.innerHTML = rows;

    // Bind action buttons
    document.querySelectorAll("[data-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var action = btn.getAttribute("data-action");
        var agentId = btn.getAttribute("data-agent");
        sendAgentCommand(agentId, action);
      });
    });
  }

  function renderAgentRow(id, agent) {
    var statusClass = "status-" + agent.status;
    var errorClass = agent.errorCount > 0 ? "error-count" : "error-count-zero";
    var lastCall = agent.lastCallAt ? formatTime(agent.lastCallAt) : "--";
    var actionBtn = "";

    if (agent.status === "active" || agent.status === "idle") {
      actionBtn =
        '<button class="btn btn-pause" data-action="pause" data-agent="' +
        id +
        '">pause</button>';
    } else if (agent.status === "paused") {
      actionBtn =
        '<button class="btn btn-resume" data-action="resume" data-agent="' +
        id +
        '">resume</button>';
    }

    return (
      "<tr>" +
      '<td><span class="agent-name">' + escapeHtml(id) + "</span></td>" +
      '<td><span class="status-badge ' + statusClass + '">' + agent.status + "</span></td>" +
      '<td class="cost">$' + agent.costThisHour.toFixed(4) + "</td>" +
      '<td class="cost">$' + agent.totalCost.toFixed(4) + "</td>" +
      '<td class="mono">' + agent.callCount.toLocaleString() + "</td>" +
      '<td class="mono">' + agent.callsThisHour.toLocaleString() + "</td>" +
      '<td class="' + errorClass + '">' + agent.errorCount + "</td>" +
      '<td class="mono">' +
      formatTokens(agent.totalInputTokens) +
      " / " +
      formatTokens(agent.totalOutputTokens) +
      "</td>" +
      "<td>" + lastCall + "</td>" +
      "<td>" + actionBtn + "</td>" +
      "</tr>"
    );
  }

  // -- Log entries --

  function addLogEntry(entry) {
    logEntries.push(entry);
    if (logEntries.length > MAX_LOG_ENTRIES) {
      logEntries = logEntries.slice(-MAX_LOG_ENTRIES);
    }
    renderLogs();
  }

  function addSystemLog(message) {
    logEntries.push({
      timestamp: new Date().toISOString(),
      agentId: "system",
      model: "",
      provider: "",
      inputTokens: 0,
      outputTokens: 0,
      cost: 0,
      latencyMs: 0,
      status: 0,
      message: message,
    });
    if (logEntries.length > MAX_LOG_ENTRIES) {
      logEntries = logEntries.slice(-MAX_LOG_ENTRIES);
    }
    renderLogs();
  }

  function renderLogs() {
    if (logEntries.length === 0) {
      logContainer.innerHTML = '<div class="empty-state">No activity yet.</div>';
      return;
    }

    var html = "";
    // Show most recent first
    for (var i = logEntries.length - 1; i >= Math.max(0, logEntries.length - 50); i--) {
      var entry = logEntries[i];

      if (entry.message) {
        // System log
        html +=
          '<div class="log-entry">' +
          '<span class="log-timestamp">' + formatTime(entry.timestamp) + "</span>" +
          '<span class="log-agent">system</span>' +
          '<span class="log-model">' + escapeHtml(entry.message) + "</span>" +
          "</div>";
      } else {
        var statusClass = entry.status < 400 ? "log-status-ok" : "log-status-error";
        html +=
          '<div class="log-entry">' +
          '<span class="log-timestamp">' + formatTime(entry.timestamp) + "</span>" +
          '<span class="log-agent">' + escapeHtml(entry.agentId) + "</span>" +
          '<span class="log-model">' +
          escapeHtml(entry.provider) + "/" + escapeHtml(entry.model) +
          "</span>" +
          '<span class="log-tokens">' +
          entry.inputTokens + "in/" + entry.outputTokens + "out" +
          "</span>" +
          '<span class="log-cost">$' + entry.cost.toFixed(6) + "</span>" +
          '<span class="log-latency">' + entry.latencyMs + "ms</span>" +
          '<span class="' + statusClass + '">' + entry.status + "</span>" +
          "</div>";
      }
    }

    logContainer.innerHTML = html;
  }

  // -- Agent commands --

  function sendAgentCommand(agentId, action) {
    var gatewayPort = window.location.port || "8080";
    // We post to the gateway API, not the dashboard server
    // For simplicity, assume the gateway is accessible on the same host
    fetch("/api/agents/" + agentId + "/" + action, { method: "POST" })
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (data.ok) {
          addSystemLog("Command '" + action + "' sent to agent " + agentId);
        }
      })
      .catch(function (err) {
        addSystemLog("Failed to send command: " + err.message);
      });
  }

  // -- Formatting helpers --

  function formatUptime(seconds) {
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    var s = Math.floor(seconds % 60);
    if (h > 0) {
      return h + "h " + pad(m) + "m " + pad(s) + "s";
    }
    return m + "m " + pad(s) + "s";
  }

  function formatTime(isoString) {
    var date = new Date(isoString);
    return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
  }

  function formatTokens(count) {
    if (count >= 1000000) {
      return (count / 1000000).toFixed(1) + "M";
    }
    if (count >= 1000) {
      return (count / 1000).toFixed(1) + "K";
    }
    return count.toString();
  }

  function pad(n) {
    return n < 10 ? "0" + n : "" + n;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // -- Initialize --

  connect();
})();
