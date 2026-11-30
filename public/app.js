(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = {
    user: null,
    servers: [],
    dms: [],
    selectedServer: null,
    selectedChannel: null,
    selectedPeer: null,
    authMode: "login",
    toastTimer: null,
    pollTimer: null,
  };

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong");
    return data;
  }

  function initials(value) {
    return (value || "?").trim().slice(0, 1).toUpperCase();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]);
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
    $("#password").setAttribute("autocomplete", mode === "login" ? "current-password" : "new-password");
    $("#auth-submit").innerHTML = mode === "login" ? 'Welcome back <span>→</span>' : 'Create my account <span>→</span>';
    $("#auth-error").textContent = "";
  }

  async function submitAuth(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = form.get("username");
    const password = form.get("password");
    $("#auth-error").textContent = "";
    try {
      const result = await api(`/api/${state.authMode === "login" ? "login" : "register"}`, {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      state.user = result.user;
      await enterApp();
    } catch (error) {
      $("#auth-error").textContent = error.message;
    }
  }

  async function enterApp() {
    $("#auth-view").classList.add("hidden");
    $("#app-view").classList.remove("hidden");
    $("#current-username").textContent = state.user.username;
    $("#self-avatar").textContent = initials(state.user.username);
    $("#user-avatar").textContent = initials(state.user.username);
    await refreshLists();
    openHome();
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (state.selectedChannel || state.selectedPeer) loadMessages(false);
    }, 5000);
  }

  async function refreshLists() {
    const [serverData, dmData] = await Promise.all([api("/api/servers"), api("/api/dms")]);
    state.servers = serverData.servers;
    state.dms = dmData.dms;
    renderServers();
    renderDms();
  }

  function renderServers() {
    const root = $("#server-icons");
    root.replaceChildren();
    for (const server of state.servers.filter((item) => item.joined)) {
      const button = document.createElement("button");
      button.className = `server-icon${state.selectedServer === server.id ? " selected" : ""}`;
      button.textContent = initials(server.name);
      button.title = server.name;
      button.setAttribute("aria-label", server.name);
      button.dataset.serverId = server.id;
      root.append(button);
    }
  }

  function renderDms() {
    const root = $("#dm-list");
    root.replaceChildren();
    for (const conversation of state.dms) {
      const row = document.createElement("button");
      row.className = `list-row${state.selectedPeer === conversation.user.username ? " active" : ""}`;
      row.dataset.peer = conversation.user.username;
      row.innerHTML = `<span class="list-avatar">${escapeHtml(initials(conversation.user.username))}</span><span class="list-copy"><b>${escapeHtml(conversation.user.username)}</b><small>${escapeHtml(conversation.lastMessage)}</small></span>`;
      root.append(row);
    }
  }

  function openHome() {
    $("#app-view").classList.remove("mobile-chat-open");
    state.selectedServer = null;
    state.selectedChannel = null;
    state.selectedPeer = null;
    $("#home-panel").classList.remove("hidden");
    $("#server-panel").classList.add("hidden");
    $("#workspace-kicker").textContent = "YOUR SPACE";
    $("#workspace-title").textContent = "Messages";
    $("#welcome-state").classList.remove("hidden");
    $("#message-list").classList.add("hidden");
    $("#message-form").classList.add("hidden");
    $("#chat-symbol").textContent = "✳";
    $("#chat-title").textContent = "Welcome home";
    $("#chat-subtitle").textContent = "A good place to begin.";
    renderServers();
    renderDms();
  }

  async function openServer(serverId) {
    $("#app-view").classList.remove("mobile-chat-open");
    const server = state.servers.find((item) => item.id === serverId);
    if (!server) return;
    state.selectedServer = server.id;
    state.selectedChannel = null;
    state.selectedPeer = null;
    $("#home-panel").classList.add("hidden");
    $("#server-panel").classList.remove("hidden");
    $("#workspace-kicker").textContent = "COMMUNITY";
    $("#workspace-title").textContent = server.name;
    $("#welcome-state").classList.remove("hidden");
    $("#message-list").classList.add("hidden");
    $("#message-form").classList.add("hidden");
    $("#chat-symbol").textContent = initials(server.name);
    $("#chat-title").textContent = server.name;
    $("#chat-subtitle").textContent = `${server.memberCount} ${server.memberCount === 1 ? "member" : "members"} · pick a channel to join in`;
    renderServers();
    try {
      const [channelData, memberData] = await Promise.all([
        api(`/api/servers/${encodeURIComponent(server.id)}/channels`),
        api(`/api/servers/${encodeURIComponent(server.id)}/members`),
      ]);
      const channels = $("#channel-list");
      channels.replaceChildren();
      for (const channel of channelData.channels) {
        const row = document.createElement("button");
        row.className = "list-row";
        row.dataset.channelId = channel.id;
        row.innerHTML = `<span class="hash">#</span><span class="list-copy"><b>${escapeHtml(channel.name)}</b></span>`;
        channels.append(row);
      }
      $("#member-count").textContent = memberData.members.length;
      const members = $("#member-list");
      members.replaceChildren();
      for (const member of memberData.members) {
        const row = document.createElement("button");
        row.className = "list-row";
        row.dataset.peer = member.username;
        row.innerHTML = `<span class="list-avatar">${escapeHtml(initials(member.username))}</span><span class="list-copy"><b>${escapeHtml(member.username)}</b></span>`;
        members.append(row);
      }
    } catch (error) {
      showToast(error.message);
    }
  }

  async function openChannel(channelId) {
    const server = state.servers.find((item) => item.id === state.selectedServer);
    const button = document.querySelector(`[data-channel-id="${CSS.escape(channelId)}"]`);
    const channelName = button?.querySelector(".list-copy b")?.textContent || "channel";
    state.selectedChannel = channelId;
    state.selectedPeer = null;
    state.selectedServer = server?.id || state.selectedServer;
    $("#app-view").classList.add("mobile-chat-open");
    $("#chat-symbol").textContent = "#";
    $("#chat-title").textContent = channelName;
    $("#chat-subtitle").textContent = server ? `in ${server.name}` : "Community channel";
    document.querySelectorAll("#channel-list .list-row").forEach((row) => row.classList.toggle("active", row.dataset.channelId === channelId));
    $("#welcome-state").classList.add("hidden");
    $("#message-list").classList.remove("hidden");
    $("#message-form").classList.remove("hidden");
    $("#message-input").placeholder = `Message #${channelName}`;
    await loadMessages();
    $("#message-input").focus();
  }

  async function openDm(username) {
    state.selectedPeer = username;
    state.selectedChannel = null;
    state.selectedServer = null;
    $("#app-view").classList.add("mobile-chat-open");
    $("#home-panel").classList.remove("hidden");
    $("#server-panel").classList.add("hidden");
    $("#workspace-kicker").textContent = "CONVERSATIONS";
    $("#workspace-title").textContent = "Messages";
    $("#chat-symbol").textContent = initials(username);
    $("#chat-title").textContent = username;
    $("#chat-subtitle").textContent = "A little space for the two of you.";
    $("#welcome-state").classList.add("hidden");
    $("#message-list").classList.remove("hidden");
    $("#message-form").classList.remove("hidden");
    $("#message-input").placeholder = `Message ${username}`;
    renderDms();
    await loadMessages();
    $("#message-input").focus();
  }

  async function loadMessages(scroll = true) {
    const target = $("#message-list");
    if (!state.selectedChannel && !state.selectedPeer) return;
    try {
      const previousScrollTop = target.scrollTop;
      const wasAtBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 48;
      const data = state.selectedChannel
        ? await api(`/api/channels/${encodeURIComponent(state.selectedChannel)}/messages`)
        : await api(`/api/dms/${encodeURIComponent(state.selectedPeer)}/messages`);
      target.replaceChildren();
      if (!data.messages.length) {
        const empty = document.createElement("div");
        empty.className = "empty-chat";
        empty.innerHTML = `<b>It starts with you.</b>Say something nice.`;
        target.append(empty);
      }
      for (const message of data.messages) {
        const item = document.createElement("article");
        item.className = "message";
        const date = new Date(message.createdAt);
        const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        item.innerHTML = `<div class="message-avatar">${escapeHtml(initials(message.sender))}</div><div class="message-body"><div class="message-meta"><b>${escapeHtml(message.sender)}</b><time>${escapeHtml(time)}</time></div><p class="message-text"></p></div>`;
        item.querySelector(".message-text").textContent = message.text;
        target.append(item);
      }
      if (scroll || wasAtBottom) target.scrollTop = target.scrollHeight;
      else target.scrollTop = previousScrollTop;
    } catch (error) {
      if (error.message !== "Please sign in to continue") showToast(error.message);
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const input = $("#message-input");
    const text = input.value.trim();
    if (!text || (!state.selectedChannel && !state.selectedPeer)) return;
    const route = state.selectedChannel
      ? `/api/channels/${encodeURIComponent(state.selectedChannel)}/messages`
      : `/api/dms/${encodeURIComponent(state.selectedPeer)}/messages`;
    try {
      await api(route, { method: "POST", body: JSON.stringify({ text }) });
      input.value = "";
      await loadMessages();
      if (state.selectedPeer) await refreshLists();
    } catch (error) {
      showToast(error.message);
    }
  }

  function closeModal() {
    $("#modal-root").replaceChildren();
  }

  function showModal(title, description, content) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `<section class="modal" role="dialog" aria-modal="true"><div class="modal-top"><div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div><button class="modal-close" aria-label="Close">×</button></div><div class="modal-content"></div></section>`;
    backdrop.querySelector(".modal-content").append(content);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop || event.target.closest(".modal-close")) closeModal();
    });
    $("#modal-root").replaceChildren(backdrop);
  }

  function showFormModal(title, description, label, placeholder, actionLabel, onSubmit) {
    const form = document.createElement("form");
    form.innerHTML = `<label>${escapeHtml(label)}<input name="value" required maxlength="48" placeholder="${escapeHtml(placeholder)}"></label><p class="form-error"></p><button class="primary-button wide" type="submit">${escapeHtml(actionLabel)} <span>→</span></button>`;
    showModal(title, description, form);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = form.querySelector(".form-error");
      try {
        await onSubmit(new FormData(form).get("value"));
        closeModal();
      } catch (problem) {
        error.textContent = problem.message;
      }
    });
    form.querySelector("input").focus();
  }

  function createServerModal() {
    showFormModal("Create a server", "Make a cozy home for your community.", "Server name", "Sunday book club", "Create server", async (name) => {
      const data = await api("/api/servers", { method: "POST", body: JSON.stringify({ name }) });
      await refreshLists();
      await openServer(data.server.id);
      await openChannel(data.channel.id);
      showToast("Your server is ready");
    });
  }

  function createChannelModal() {
    if (!state.selectedServer) return showToast("Open a server first");
    showFormModal("Add a channel", "Give this conversation a name.", "Channel name", "introductions", "Create channel", async (name) => {
      const data = await api(`/api/servers/${encodeURIComponent(state.selectedServer)}/channels`, {
        method: "POST", body: JSON.stringify({ name }),
      });
      const serverId = state.selectedServer;
      await openServer(serverId);
      await openChannel(data.channel.id);
    });
  }

  async function discoverModal() {
    const content = document.createElement("div");
    content.innerHTML = '<div class="modal-list"></div>';
    showModal("Explore servers", "Find a community or make a place of your own.", content);
    try {
      const { servers } = await api("/api/servers");
      const list = content.querySelector(".modal-list");
      if (!servers.length) list.innerHTML = '<div class="modal-empty">No communities yet. Start one and invite your people.</div>';
      for (const server of servers) {
        const item = document.createElement("div");
        item.className = "modal-item";
        item.innerHTML = `<span class="list-avatar">${escapeHtml(initials(server.name))}</span><span class="list-copy"><b>${escapeHtml(server.name)}</b><small>${server.memberCount} ${server.memberCount === 1 ? "member" : "members"}</small></span><button class="${server.joined ? "secondary-button" : "primary-button"}">${server.joined ? "Open" : "Join"}</button>`;
        item.querySelector("button").addEventListener("click", async () => {
          try {
            if (!server.joined) await api(`/api/servers/${encodeURIComponent(server.id)}/join`, { method: "POST" });
            await refreshLists();
            closeModal();
            await openServer(server.id);
            if (!server.joined) showToast(`Welcome to ${server.name}`);
          } catch (error) { showToast(error.message); }
        });
        list.append(item);
      }
      const create = document.createElement("button");
      create.className = "secondary-button";
      create.textContent = "＋ Create a server";
      create.style.marginTop = "12px";
      create.addEventListener("click", () => { closeModal(); createServerModal(); });
      content.append(create);
    } catch (error) { showToast(error.message); }
  }

  async function newDmModal() {
    const content = document.createElement("div");
    content.innerHTML = '<input class="user-search" placeholder="Find someone by username"><div class="modal-list"></div>';
    showModal("Start a conversation", "Search for a person and say hello.", content);
    const input = content.querySelector(".user-search");
    const list = content.querySelector(".modal-list");
    let timer;
    async function search() {
      try {
        const { users } = await api(`/api/users?q=${encodeURIComponent(input.value.trim())}`);
        list.replaceChildren();
        if (!users.length) {
          const empty = document.createElement("div");
          empty.className = "modal-empty";
          empty.textContent = input.value.trim() ? "No one by that name yet." : "Create another account to start a conversation.";
          list.append(empty);
          return;
        }
        for (const person of users) {
          const item = document.createElement("div");
          item.className = "modal-item";
          item.innerHTML = `<span class="list-avatar">${escapeHtml(initials(person.username))}</span><span class="list-copy"><b>${escapeHtml(person.username)}</b><small>Available for a chat</small></span><button class="primary-button">Message</button>`;
          item.querySelector("button").addEventListener("click", async () => {
            closeModal();
            await openDm(person.username);
          });
          list.append(item);
        }
      } catch (error) { showToast(error.message); }
    }
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 180); });
    await search();
    input.focus();
  }

  async function logout() {
    await api("/api/logout", { method: "POST" });
    clearInterval(state.pollTimer);
    state.user = null;
    state.selectedChannel = null;
    state.selectedPeer = null;
    $("#app-view").classList.add("hidden");
    $("#auth-view").classList.remove("hidden");
    $("#auth-form").reset();
    setAuthMode("login");
  }

  function mobileBack() {
    if (state.selectedServer) openServer(state.selectedServer);
    else openHome();
  }

  document.addEventListener("click", async (event) => {
    const serverButton = event.target.closest("[data-server-id]");
    if (serverButton) return openServer(serverButton.dataset.serverId);
    const channelButton = event.target.closest("[data-channel-id]");
    if (channelButton) return openChannel(channelButton.dataset.channelId);
    const peerButton = event.target.closest("[data-peer]");
    if (peerButton) return openDm(peerButton.dataset.peer);
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (!action) return;
    try {
      if (action === "home" || action === "open-home") {
        if (event.target.closest(".mobile-back")) mobileBack();
        else openHome();
      }
      if (action === "open-dms") newDmModal();
      if (action === "create-server") createServerModal();
      if (action === "create-channel") createChannelModal();
      if (action === "discover") discoverModal();
      if (action === "new-dm") newDmModal();
      if (action === "logout") await logout();
    } catch (error) { showToast(error.message); }
  });

  document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => setAuthMode(tab.dataset.mode)));
  $("#auth-form").addEventListener("submit", submitAuth);
  $("#message-form").addEventListener("submit", sendMessage);

  api("/api/me").then(async ({ user }) => {
    if (user) {
      state.user = user;
      await enterApp();
    }
  }).catch((error) => showToast(error.message));
})();
