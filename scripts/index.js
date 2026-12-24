// Look of the site for every visitor: header/footer theme ("white" or "gray")
// and home list style ("list" or "timeline"). The admin sets it on the note
// manager page; it is stored on the server and cached here so pages draw in
// the right look straight away.
const LOOK_KEY = "VSB_LOOK";
const LOOK_DEFAULT = { theme: "white", list: "list" };
const readLook = () => {
  try {
    return { ...LOOK_DEFAULT, ...JSON.parse(localStorage.getItem(LOOK_KEY) || "{}") };
  } catch (e) {
    return { ...LOOK_DEFAULT };
  }
};
const getTheme = () => (readLook().theme === "gray" ? "gray" : "white");
const getListStyle = () => (readLook().list === "timeline" ? "timeline" : "list");
const applyLook = () => {
  document.documentElement.dataset.theme = getTheme();
  document.documentElement.dataset.list = getListStyle();
};
const keepLook = (look = {}) => {
  localStorage.setItem(LOOK_KEY, JSON.stringify({ theme: look.theme, list: look.list }));
  applyLook();
};
applyLook();

let server_url = localStorage.getItem("server_url");
const FALLBACK_URLS = [
  "https://crud-blog.onrender.com",
  "https://illustrated-tribes-viruses-mono.trycloudflare.com"
];

// The main backend runs on Render's free plan, which sleeps when idle and
// needs up to about a minute to start again. Instead of failing straight
// away, we wake it up and keep retrying until it answers.
const PRIMARY_URL = FALLBACK_URLS[0];
const SERVER_OK_KEY = "SERVER_OK_AT"; // when a health check last passed
const RECENTLY_OK_MS = 5 * 60 * 1000; // skip the early wake-up ping inside this window
const WAKE_MAX_MS = window.WAKE_MAX_MS || 90 * 1000; // give up waiting after this long

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const checkEndpointHealth = async (baseUrl, timeout = 3000) => {
  try {
    const res = await axios.get(`${baseUrl}/health`, { timeout });
    const ok = res.status === 200 && res.data.status === "ok";
    if (ok) {
      localStorage.setItem(SERVER_OK_KEY, String(Date.now()));
    }
    return ok;
  } catch (e) {
    return false;
  }
};

const serverRecentlyOk = () =>
  Date.now() - Number(localStorage.getItem(SERVER_OK_KEY) || 0) < RECENTLY_OK_MS;

// Start waking the Render server as soon as the script loads, so it boots
// while the page does its other checks. Not needed if it answered recently.
if (!serverRecentlyOk()) {
  axios.get(`${PRIMARY_URL}/health`, { timeout: 60000 }).catch(() => { });
}

// A small notice under the header while we wait for the server
const showServerNotice = (html) => {
  if (!document.body) return;
  let box = document.getElementById("server-notice");
  if (!box) {
    box = document.createElement("div");
    box.id = "server-notice";
    box.setAttribute("role", "status");
    document.body.appendChild(box);
  }
  box.innerHTML = html;
};

const hideServerNotice = () => {
  const box = document.getElementById("server-notice");
  if (box) box.remove();
};

// Keep asking the server until it is awake: long per-try timeouts (a
// sleeping Render app holds the first request while it boots), short
// pauses that grow from 3s to 5s, and an overall limit.
const wakeServer = async (baseUrl) => {
  const startedAt = Date.now();
  let attempt = 0;
  while (Date.now() - startedAt < WAKE_MAX_MS) {
    attempt += 1;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    showServerNotice(
      `<span class="server-spinner" aria-hidden="true"></span>` +
      `Waking up the server, this can take up to a minute... ` +
      `<span class="server-notice-sub">(try ${attempt}, ${seconds}s)</span>`
    );
    if (await checkEndpointHealth(baseUrl, 15000)) {
      hideServerNotice();
      return true;
    }
    await sleep(Math.min(3000 + (attempt - 1) * 1000, 5000));
  }
  return false;
};

// Let the reader try again, or point the site at another server
const askToRetry = () =>
  new Promise((resolve) => {
    showServerNotice(
      `The server is still asleep. ` +
      `<button class="link-btn" id="server-retry">Try again</button>` +
      `<button class="link-btn" id="server-other">Use another server</button>`
    );
    document.getElementById("server-retry").onclick = () => resolve("retry");
    document.getElementById("server-other").onclick = () => resolve("other");
  });

const findServerUrl = async () => {
  // 1. the server that worked last time, if it answers quickly
  const saved = localStorage.getItem("server_url");
  if (saved && await checkEndpointHealth(saved)) {
    return saved;
  }

  showServerNotice(`<span class="server-spinner" aria-hidden="true"></span>Connecting to the server...`);

  // 2. try ngrok
  try {
    const res = await axios.get(`https://api.ngrok.com/endpoints`, {
      headers: {
        Authorization: 'Bearer 2dMZI5dzp1Ze1qxfQZVDpbJT12m_2gH6aoCDHEd5mXUQ1eFS4',
        "Ngrok-Version": "2"
      }
    });

    const endpoints = res.data.endpoints;
    if (endpoints.length > 0) {
      const ngrokUrl = endpoints[0].public_url;

      if (await checkEndpointHealth(ngrokUrl)) {
        hideServerNotice();
        localStorage.setItem("server_url", ngrokUrl);
        return ngrokUrl;
      }
    }
  } catch (e) {
    console.log("ngrok failed");
  }

  // 3. try fallback URLs once each
  for (const url of FALLBACK_URLS) {
    if (await checkEndpointHealth(url)) {
      hideServerNotice();
      localStorage.setItem("server_url", url);
      return url;
    }
  }

  // 4. the Render server is probably asleep: wake it up and wait
  while (true) {
    if (await wakeServer(PRIMARY_URL)) {
      localStorage.setItem("server_url", PRIMARY_URL);
      return PRIMARY_URL;
    }
    const choice = await askToRetry();
    if (choice === "other") {
      const userUrl = prompt("Enter server URL:");
      if (userUrl && await checkEndpointHealth(userUrl)) {
        hideServerNotice();
        localStorage.setItem("server_url", userUrl);
        return userUrl;
      }
    }
  }
};

// Several parts of a page ask for the server at once; share one lookup.
let serverUrlPromise = null;
const getServerUrl = async () => {
  if (!serverUrlPromise) {
    serverUrlPromise = findServerUrl().then((url) => {
      server_url = url;
      loadSiteLook();
      return url;
    });
  }
  return serverUrlPromise;
};

// Fetch the site look once per page; keeps the cached look if the server
// does not answer (or does not have the setting yet).
let siteLookPromise = null;
const loadSiteLook = () => {
  if (!siteLookPromise) {
    siteLookPromise = (async () => {
      try {
        const url = await getServerUrl();
        const res = await axios.get(`${url}/setting/look`, { timeout: 8000 });
        if (res.data.code === "00") keepLook(res.data.msg);
      } catch (e) {
        console.log("site look not loaded");
      }
      return readLook();
    })();
  }
  return siteLookPromise;
};

// Admin only (the server checks): change the look for everyone
const saveSiteLook = async (change) => {
  try {
    const url = await getServerUrl();
    const res = await axios.post(`${url}/setting/look`, change, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    if (res.data.code === "00") {
      keepLook(res.data.msg);
      return { ok: true };
    }
    return { ok: false, msg: String(res.data.msg).replace(/^Error: /, "") };
  } catch (e) {
    return { ok: false, msg: "Could not save, please try again." };
  }
};

const perPage = 10;
const deltaPage = 2;
const ACT = ["view", "like", "dislike"];
const nextPrefix = 'NEXT_';
const prevPrefix = 'PREV_';
const currentPageKey = 'CURRENT_PAGE';

const stateMap = {
  "0": "Public",
  "1": "Private",
  "2": "Hidden",
  "3": "Sharing",
}

const emojis = [
  "😀", "😁", "😂", "🤣", "😃", "😄", "😅", "😆", "😉", "😊", "😋", "😎", "😍", "😘", "😗",
  "😙", "😚", "☺️", "🙂", "🤗", "🤩", "🤔", "🤨", "😐", "😑", "😶", "🙄", "😏", "😣", "😥",
  "😮", "🤐", "😯", "😪", "😫", "😴", "😌", "😛", "😜", "😝", "🤤", "😒", "😓", "😔", "😕",
  "🙃", "🤑", "😲", "☹️", "🙁", "😖", "😞", "😟", "😤", "😢", "😭", "😦", "😧", "😨", "😩",
  "🤯", "😬", "😰", "😱", "😳", "🤪", "😵", "😡", "😠", "🤬", "😷", "🤒", "🤕", "🤢", "🤮",
  "🤧", "😇", "🤠", "🤡", "🤥", "🤫", "🤭", "🧐", "🤓", "😈", "👿", "👹", "👺", "💀", "👻",
  "👽", "👾", "🤖", "💩", "😺", "😸", "😹", "😻", "😼", "😽", "🙀", "😿", "😾", "❤️", "💛", "💚", "💙", "💜", "🖤", "💔", "❣️", "💕", "💞", "💓", "💗", "💖", "💘",
  "💝", "💟"
];


const loadEmojis = (textarea) => {
  const emojiList = document.getElementById('emojiList');

  emojis.forEach(emoji => {
    const span = document.createElement('span');
    span.className = 'emoji';
    span.textContent = emoji;
    span.addEventListener('click', () => insertEmoji(emoji));
    emojiList.appendChild(span);
  });

  function insertEmoji(emoji) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;
    textarea.value = text.slice(0, start) + emoji + text.slice(end);
    textarea.setSelectionRange(start + emoji.length, start + emoji.length);
    textarea.focus();
    if (txtPreview) {
      txtPreview.innerHTML = renderNote(txtField.value);
    }
  }
}

const clearCache = (prefix) => {
  var arr = []; // Array to hold the keys
  // Iterate over localStorage and insert the keys that meet the condition into arr
  for (let i = 0; i < localStorage.length; i++) {
    if (localStorage.key(i).substring(0, prefix.length) == prefix) {
      arr.push(localStorage.key(i));
    }
  }
  // Iterate over arr and remove the items by key
  for (let i = 0; i < arr.length; i++) {
    localStorage.removeItem(arr[i]);
  }
}

const handleSerializeNote = async (listNote = []) => {
  clearCache(nextPrefix);
  clearCache(prevPrefix);
  for (let idx = 0; idx < listNote.length; idx++) {
    const currentNote = listNote[idx];
    let key = `${nextPrefix}${currentNote._id}`;
    if (idx != listNote.length - 1) {
      localStorage.setItem(key, listNote[idx + 1]._id);
    }

    key = `${prevPrefix}${currentNote._id}`;
    if (idx > 0) {
      localStorage.setItem(key, listNote[idx - 1]._id)
    }
  }
}

const getFooter = () => {
  const footer = document.getElementsByClassName("footer")[0]
  footer.innerHTML = `
    <a class="mr-1" href="https://github.com/longhubk">Github</a>
    <a class="mr-1" href="https://www.youtube.com/channel/UC8fMajduEZycJJfdyLNhYdg">Youtube</a>
    <span class="footer-copy">&copy; ${new Date().getFullYear()} VSB</span>
    <button onclick="goToDown()" class="scroll-btn" id="down-btn" title="Go to down">
      <img src="assets/vsb_icon_down.png" class="icon30" alt="v" />
    </button>
    <button onclick="goToTop()" class="scroll-btn" id="top-btn" title="Go to top">
      <img src="assets/vsb_icon_up.png" class="icon30" alt="^" />
    </button>
  `;

  const updateFooter = () => {
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    // Browser zoom makes scrollTop fractional, so allow a couple of pixels
    // of slack, otherwise the footer never shows at the bottom when zoomed.
    if (Math.ceil(scrollTop + window.innerHeight) >= document.documentElement.scrollHeight - 2) {
      // Show footer when at the bottom
      footer.classList.add('show');
    } else {
      // Hide footer when scrolling up
      footer.classList.remove('show');
    }
  };
  window.addEventListener('scroll', updateFooter);
  window.addEventListener('resize', updateFooter);

  // Initially show the footer if the content is shorter than the viewport
  // document.addEventListener('DOMContentLoaded', function () {
  const isContentShort = document.documentElement.scrollHeight <= window.innerHeight;
  if (isContentShort) {
    footer.classList.add('show');
  }
};

const getQueryParam = (param) => {
  const urlSearchParams = new URLSearchParams(window.location.search);
  const params = Object.fromEntries(urlSearchParams.entries());
  return params[param];
};

// Pager: "< 1 ... 4 5 6 ... 8 >": first and last page always shown, a few pages
// around the current one, and "…" where pages are skipped.
const createPageItem = async (countNote, page = 1) => {
  const current = Number(page) || 1;
  const maxPage = Math.max(1, Math.ceil(countNote / perPage));
  const btn = (numPage, display, label, extraClass = "") =>
    `<button class="pg-btn ${extraClass}" aria-label="${label}" onclick="insertParam('page', ${numPage})">${display}</button>`;
  const num = (n) =>
    n === current
      ? `<button class="pg-btn pg-cur" id="current-page" aria-current="page" disabled>${n}</button>`
      : btn(n, n, `Page ${n}`);
  const gap = `<span class="pg-gap" aria-hidden="true">&hellip;</span>`;
  // fewer numbers on a phone so the pager stays on one line
  const delta = window.innerWidth <= 600 ? 1 : deltaPage;

  let html = "";
  if (current > 1) html += btn(current - 1, "&lsaquo;", "Previous page", "pg-arrow");
  html += num(1);
  const from = Math.max(2, current - delta);
  const to = Math.min(maxPage - 1, current + delta);
  if (from > 2) html += gap;
  for (let n = from; n <= to; n++) html += num(n);
  if (to < maxPage - 1) html += gap;
  if (maxPage > 1) html += num(maxPage);
  if (current < maxPage) html += btn(current + 1, "&rsaquo;", "Next page", "pg-arrow");
  return html;
};

const checkIsLogin = async () => {
  await getServerUrl();

  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.get(`${server_url}/user/profile`, {
        headers: { Authorization: `Bearer ${oldTK}` },
      });
      if (data.data.code === "00") {
        return data.data.msg.user.username;
      } else {
        return false;
      }
    } catch (err) {
      console.log(err);
    }
  } else {
    return false;
  }
};

// Page to go back to after logging in (login.html?next=/quick.html).
// Only a path on this site, never another site's address.
const loginNextPath = () => {
  const next = getQueryParam("next");
  return next && /^\/(?![\/\\])[\w.\-\/?=&%]*$/.test(next) ? next : null;
};

const logout = () => {
  const oldTK = localStorage.getItem("token");
  localStorage.removeItem("token");
  location.reload();
};

const login = (us, pw) => {
  axios
    .post(`${server_url}/user/login`, { username: us, password: pw })
    .then((data) => {
      const { msg, code } = data.data;
      if (code === "00") {
        // window.alert("login success");
        localStorage.setItem("token", msg.token);
        localStorage.removeItem("TAGS");
        // location.reload();
        window.location.href = loginNextPath() || "/note.manager.html";
      } else {
        window.alert("login fail", msg);
      }
    })
    .catch((err) => {
      window.alert("login fail", err.msg);
    });
};

const signup = (us, pw, pwa) => {
  axios
    .post(`${server_url}/user/signup`, {
      username: us,
      password: pw,
      passwordAgain: pwa,
    })
    .then((data) => {
      const { msg, code } = data.data;
      if (code === "00") {
        window.alert("Sign up success");
        location.reload();
      } else {
        window.alert("Sign up fail", msg);
      }
    })
    .catch((err) => {
      window.alert("Sign up fail", err.msg);
    });
};

const renderNote = (rawMD) => {
  let md = new Remarkable({
    highlight: function (str, lang) {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return hljs.highlight(lang, str).value;
        } catch (err) { }
      }
      try {
        return hljs.highlightAuto(str).value;
      } catch (err) { }
      return ""; // use external default escaping
    },
  });
  const res = md.render(rawMD);
  return res;
};

const getListAudio = async () => {
  try {
    const url = `${server_url}/note/audio/`;
    const data = await axios.get(url);
    if (data.data.code === "00") {
      let res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getAdminListNote = async (page = 1, keyword, tag, state) => {
  try {
    const oldTK = localStorage.getItem("token");
    const url = `${server_url}/note/page-ad/${page}`;
    const kwUrl = keyword ? `${url}?keyword=${keyword}` : url;
    const tgUrl =
      keyword && tag
        ? `${kwUrl}&tag=${tag}`
        : tag
          ? `${url}?tag=${tag}`
          : kwUrl;
    const stateUrl = state ? `${tgUrl}?state=${state}` : tgUrl;
    console.log({ stateUrl });
    const data = await axios.get(stateUrl, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      handleSerializeNote(res);
      localStorage.setItem(currentPageKey, JSON.stringify({ type: 'admin', page, keyword, tag }))
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getListNote = async (page = 1, keyword = "") => {
  try {
    const data = await axios.get(
      `${server_url}/note/page/${page}${keyword ? `?keyword=${keyword}` : ""}`
    );
    if (data.data.code === "00") {
      const res = data.data.msg;
      localStorage.setItem(currentPageKey, JSON.stringify({ type: 'user', page, keyword }))
      handleSerializeNote(res);
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const insertParam = (key, value, inc = "") => {
  key = encodeURIComponent(key);
  value = encodeURIComponent(value);

  var kvp = document.location.search
    .substr(1)
    .split("&")
    .filter((e) => e.includes(inc));

  let i = 0;

  for (; i < kvp.length; i++) {
    if (kvp[i].startsWith(key + "=")) {
      let pair = kvp[i].split("=");
      pair[1] = value;
      kvp[i] = pair.join("=");
      break;
    }
  }

  if (i >= kvp.length) {
    kvp[kvp.length] = [key, value].join("=");
  }

  let params = kvp.join("&");

  document.location.search = params;
};

const getAdminNote = async (noteId) => {
  try {
    const oldTK = localStorage.getItem("token");
    const data = await axios.get(`${server_url}/note/one-ad/${noteId}`, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getNote = async (noteId) => {
  try {
    const data = await axios.get(`${server_url}/note/one/${noteId}`);
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getCountNote = async (keyword = "") => {
  try {
    const data = await axios.get(
      `${server_url}/note/count${keyword ? `?keyword=${keyword}` : ""}`
    );
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getNoteShare = async (noteId) => {
  try {
    const data = await axios.get(`${server_url}/note/one-share/${noteId}`);
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getAdminCountNote = async (keyword = "", tag = "") => {
  try {
    const oldTK = localStorage.getItem("token");
    const uri = `${server_url}/note/count-ad${keyword ? `?keyword=${keyword}` : ""
      }${tag ? `${keyword === "" ? "?" : "&"}tag=${tag}` : ""} `;
    const data = await axios.get(uri, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const updateNote = async (updateData, oldData) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/note/update`,
        { updateData, oldData },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const createNote = async (title, content, state = 0, tag, extra = {}) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/note/`,
        { title, content, state, tag, ...extra },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const createNewTag = async (tag) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/tag/`,
        { tag },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      localStorage.removeItem("tags");
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const updateTag = async (tag, tagId) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/tag/update`,
        { tag, tagId },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      localStorage.removeItem("tags");
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const getTag = async () => {
  try {
    const cache = localStorage.getItem("tags");
    if (cache) return JSON.parse(cache);
    const oldTK = localStorage.getItem("token");
    const data = await axios.get(`${server_url}/tag/`, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      localStorage.setItem("tags", JSON.stringify(res));
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const changeNoteAction = async (noteId, action, oldAction) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/note/action`,
        { noteId, action, oldAction },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      localStorage.removeItem("ACTS");
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const getNoteAction = async (act = 1) => {
  try {
    const cache = localStorage.getItem("ACTS");
    if (cache) return JSON.parse(cache);
    const oldTK = localStorage.getItem("token");
    const data = await axios.get(`${server_url}/note/action/${act}`, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      localStorage.setItem("ACTS", JSON.stringify(res));
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const getComments = async (noteId) => {
  try {
    const oldTK = localStorage.getItem("token");
    const data = await axios.get(`${server_url}/cmt/${noteId}`, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

const deleteNote = async (noteId) => {
  try {
    const oldTK = localStorage.getItem("token");
    const data = await axios.delete(`${server_url}/note/delete/${noteId}`, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
};

window.onscroll = function () {
  scrollFunction();
};

const scrollFunction = () => {
  const topBtn = document.getElementById("top-btn");
  const downBtn = document.getElementById("down-btn");

  if (topBtn && downBtn) {
    if (window.innerWidth < 1000) {
      topBtn.style.display = "none";
      downBtn.style.display = "none";
    } else {
      if (
        document.body.scrollTop > 20 ||
        document.documentElement.scrollTop > 20
      ) {
        topBtn.style.display = "block";
        downBtn.style.display = "none";
      } else {
        topBtn.style.display = "none";
        downBtn.style.display = "block";
      }
    }
  }
};

const goToTop = () => {
  document.body.scrollTop = 0;
  document.documentElement.scrollTop = 0;
};

const goToDown = () => {
  window.scrollTo(0, document.body.scrollHeight);
};

const createComment = async (comment) => {
  const oldTK = localStorage.getItem("token");
  if (oldTK) {
    try {
      const data = await axios.post(
        `${server_url}/cmt/`,
        { ...comment },
        { headers: { Authorization: `Bearer ${oldTK}` } }
      );
      return data.data;
    } catch (err) {
      console.log(err);
    }
  } else {
    return { code: "09", msg: "no token" };
  }
};

const uploadAudio = async (id) => {
  const formData = new FormData();
  const files = document.getElementById("txt-audio");
  formData.append("audio", files.files[0]);
  const oldTK = localStorage.getItem("token");
  axios.post(`${server_url}/note/upload/${id}`, formData, {
    headers: {
      "Content-Type": "multipart/form-data",
      Authorization: `Bearer ${oldTK}`,
    },
  });
};

const uploadImage = async (api_key) => {
  const btn = document.getElementById('btn-img');
  btn.disabled = true;
  if (!api_key) {
    api_key = "b012d9e7d36dd261a914c2f5a9766c13";
  }
  const formData = new FormData();
  const files = document.getElementById("img-inp");
  formData.append("image", files.files[0]);
  const res = await axios.post(
    `https://api.imgbb.com/1/upload?expiration=15552000&key=${api_key}`,
    formData
  );
  const url = res.data.data.display_url;
  console.log({ data: res.data, url });
  if (url) {
    const txt = document.getElementById("txt-content");
    console.log("val", txt.value);
    txt.value = txt.value + `\n![img1](${url})`;
  }
  btn.disabled = false;
  files.value = '';
  return res.data;
};

const redirect = (uri) => {
  window.location.href = uri ? uri : "/";
};

const NOT_FOUND = "404 NOT FOUND";

const addMangerNav = (username) => {
  const nav = document.getElementById("nav-man");
  nav.innerHTML =
    nav.innerHTML + `<li><a href="/note.manager.html">${username}</a></li>`;
};

const getPageInfo = (countNote, currentPage) =>
  `<p class="sub-txt page-info">${countNote} posts &middot; page ${currentPage} of ${Math.max(1, Math.ceil(
    countNote / perPage
  ))}</p>`;

const getAdminRandomNote = async () => {
  try {
    const oldTK = localStorage.getItem("token");
    const uri = `${server_url}/note/random-ad`;
    const data = await axios.get(uri, {
      headers: { Authorization: `Bearer ${oldTK}` },
    });
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
}

const getRandomNote = async () => {
  try {
    const uri = `${server_url}/note/random`;
    const data = await axios.get(uri);
    if (data.data.code === "00") {
      const res = data.data.msg;
      return res;
    } else {
      return false;
    }
  } catch (err) {
    console.log(err);
  }
}

const dateVNFormat = (date) => {
  return new Date(date).toLocaleDateString('vi-VN', {
    // dateStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
}

const dateTimeVNFormat = (date) => {
  // dateStyle: 'short',
  const d = new Date(date);
  return `${d.toLocaleDateString('vi-VN')} ${d.toLocaleTimeString('vi-VN')} `
}


// ---------- Pictures from Google Photos ----------
// The blog keeps only the picture's address on Google's image server
// (googleusercontent.com) and the share link it came from; the server turns a
// share link into that address. A size is added when showing it ("=w1200",
// "=s112-c" for a square crop).
const isGooglePhoto = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)googleusercontent\.com$/.test(u.hostname);
  } catch (e) {
    return false;
  }
};

const resolveGooglePhotos = async (shareUrl) => {
  const url = await getServerUrl();
  const res = await axios.get(`${url}/image/resolve`, { params: { url: shareUrl }, timeout: 20000 });
  if (res.data.code === "00") return res.data.msg;
  throw Error(String(res.data.msg).replace(/^Error: /, ""));
};

// Picture inside a post: the share link rides along after "#gp=" so a page
// can ask for a fresh address if Google ever moves the picture
const googlePhotoMarkdown = (image, shareUrl) =>
  `![](${image}=w1200#gp=${encodeURIComponent(shareUrl)})`;

const watchGooglePhotos = (root) => {
  if (!root) return;
  root.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") || "";
    const m = src.match(/=([\w-]+)#gp=(.+)$/);
    if (!m) return;
    const retry = async () => {
      if (img.dataset.gpRetried) return;
      img.dataset.gpRetried = "1";
      try {
        const { image } = await resolveGooglePhotos(decodeURIComponent(m[2]));
        img.src = `${image}=${m[1]}#gp=${m[2]}`;
      } catch (e) {
        console.log("picture not found again");
      }
    };
    img.addEventListener("error", retry);
    if (img.complete && img.naturalWidth === 0) retry();
  });
};

// Editor panel (new note and edit pages): paste a share link, then use it as
// the post's picture or put it in the post
const setupGooglePhotosPanel = ({ textarea, onTextChange, initial = {}, onPictureChange }) => {
  const link = document.getElementById("gp-link");
  const status = document.getElementById("gp-status");
  const current = document.getElementById("gp-current");
  const currentImg = document.getElementById("gp-current-img");
  const buttons = document.querySelectorAll(".gp-actions button");
  const picture = { thumbnail: initial.thumbnail || "", thumbnailSource: initial.thumbnailSource || "" };

  const say = (text, kind = "") => {
    status.textContent = text;
    status.className = `gp-status ${kind}`;
  };
  const sourceLink = document.getElementById("gp-source");
  const showPicture = () => {
    current.hidden = !picture.thumbnail;
    if (picture.thumbnail) currentImg.src = `${picture.thumbnail}=s112-c`;
    if (sourceLink) {
      sourceLink.hidden = !picture.thumbnailSource;
      if (picture.thumbnailSource) sourceLink.href = picture.thumbnailSource;
    }
    if (onPictureChange) onPictureChange({ ...picture });
  };
  const resolveLink = async () => {
    const share = link.value.trim();
    if (!share) {
      say("Paste a Google Photos share link first.", "err");
      return null;
    }
    buttons.forEach((b) => (b.disabled = true));
    say("Getting the picture from Google Photos...");
    try {
      const res = await resolveGooglePhotos(share);
      say("");
      return res;
    } catch (e) {
      say(e.message || "Could not get the picture from this link.", "err");
      return null;
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };

  // Google Photos can't be shown inside this page, so it opens in a window
  // almost as big as the screen, next to the editor (a new tab on phones)
  document.getElementById("gp-open").onclick = () => {
    const url = "https://photos.google.com/";
    if (window.innerWidth <= 600) {
      window.open(url, "_blank", "noopener");
      return;
    }
    const w = Math.round(screen.availWidth * 0.85);
    const h = Math.round(screen.availHeight * 0.85);
    const left = Math.round((screen.availWidth - w) / 2);
    const top = Math.round((screen.availHeight - h) / 2);
    const win = window.open(url, "google-photos", `popup,width=${w},height=${h},left=${left},top=${top}`);
    if (win) {
      win.opener = null;
      win.focus();
      say("Google Photos is open in a new window. Copy the share link, then come back and press Paste.");
    } else {
      window.open(url, "_blank", "noopener");
    }
  };

  // Paste the copied share link without clicking into the box
  document.getElementById("gp-paste").onclick = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        say("Nothing copied yet. Copy the share link in Google Photos first.", "err");
        return;
      }
      link.value = text;
      say("Link pasted. Now use it as the post picture or insert it into the post.");
    } catch (e) {
      link.focus();
      say("Your browser didn't allow pasting from here. Click the box and press Ctrl+V (or long-press, Paste).", "err");
    }
  };

  document.getElementById("gp-use").onclick = async () => {
    const res = await resolveLink();
    if (!res) return;
    picture.thumbnail = res.image;
    picture.thumbnailSource = res.source;
    showPicture();
    say("Post picture set. It is saved when you create or update the post.", "ok");
  };
  document.getElementById("gp-insert").onclick = async () => {
    const res = await resolveLink();
    if (!res) return;
    const md = googlePhotoMarkdown(res.image, res.source);
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    // Own paragraph, so the picture sits on its own line in the post
    const padBefore = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const padAfter = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    textarea.value = `${before}${padBefore}${md}${padAfter}${after}`;
    const caret = (before + padBefore + md + padAfter).length;
    textarea.setSelectionRange(caret, caret);
    if (onTextChange) onTextChange();
    say("Picture added to the post.", "ok");
    link.value = "";
  };
  document.getElementById("gp-remove").onclick = () => {
    picture.thumbnail = "";
    picture.thumbnailSource = "";
    showPicture();
    say("Post picture removed. It is saved when you create or update the post.", "ok");
  };
  showPicture();
  return picture;
};

// ---------- Post avatars ----------
// Avatar at the start of each row (home and manage lists): the post's picture when the server sends
// one (note.thumbnail), otherwise the first letter of the
// title on a soft color that stays the same for each post.
const POST_AVATAR_COLORS = [
  ["#fde2e4", "#b23a48"],
  ["#dcebff", "#2b5c9e"],
  ["#e2f2ea", "#2f6b4f"],
  ["#fff1d6", "#9a6312"],
  ["#ede7f6", "#5e3d99"],
  ["#e0f4f4", "#1f6f75"],
  ["#fce8d8", "#a0522d"],
  ["#eef3d9", "#5a6b1f"],
];
const postAvatar = (note) => {
  if (note.thumbnail) {
    const src = isGooglePhoto(note.thumbnail) ? `${note.thumbnail}=s112-c` : note.thumbnail;
    const source = note.thumbnailSource ? encodeURIComponent(note.thumbnailSource) : "";
    return `<img class="note-avatar" src="${src}" alt="" loading="lazy" data-source="${source}" data-letter="${encodeURIComponent(postLetterAvatar(note))}" onerror="postAvatarFailed(this)" />`;
  }
  return postLetterAvatar(note);
};

// A picture that no longer loads: ask for a fresh address once from its
// Google Photos share link, otherwise show the letter instead
const postAvatarFailed = async (img) => {
  const source = img.dataset.source;
  if (source && !img.dataset.retried) {
    img.dataset.retried = "1";
    try {
      const { image } = await resolveGooglePhotos(decodeURIComponent(source));
      img.src = `${image}=s112-c`;
      return;
    } catch (e) { }
  }
  img.outerHTML = decodeURIComponent(img.dataset.letter);
};

const postLetterAvatar = (note) => {
  const title = String(note.title || "");
  const letter = (title.match(/\p{L}/u) || [title.trim()[0] || "?"])[0].toUpperCase();
  let hash = 0;
  for (const ch of String(note._id || title)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const [bg, fg] = POST_AVATAR_COLORS[hash % POST_AVATAR_COLORS.length];
  return `<span class="note-avatar" aria-hidden="true" style="background-color:${bg};color:${fg}">${letter}</span>`;
};


// Cover picture at the top of a post. Removed if it can't be shown, after
// asking once for a fresh address from its Google Photos share link.
const showPostCover = (holder, note) => {
  holder.innerHTML = "";
  holder.hidden = true;
  if (!note || !note.thumbnail) return;
  const size = "=w1600";
  const img = document.createElement("img");
  img.className = "post-cover";
  img.alt = "";
  img.src = isGooglePhoto(note.thumbnail) ? `${note.thumbnail}${size}` : note.thumbnail;
  img.addEventListener("error", async () => {
    if (note.thumbnailSource && !img.dataset.retried) {
      img.dataset.retried = "1";
      try {
        const { image } = await resolveGooglePhotos(note.thumbnailSource);
        img.src = `${image}${size}`;
        return;
      } catch (e) { }
    }
    holder.hidden = true;
    img.remove();
  });
  holder.appendChild(img);
  holder.hidden = false;
};

// Pages cached by the browser from before the rename still call noteAvatar.
// A plain property (not a declaration) so older pages that declare their own
// noteAvatar don't clash with it.
window.noteAvatar = postAvatar;

// ---------- AI diary inside a note ----------
// The nightly diary agent writes its story after this marker line. Above
// it is the raw note, which is never changed; the post page shows the two
// as tabs. (quick.html adds new ideas above the marker too.)
const NOTE_DIARY_MARK = "<!-- nhat-ky-ai -->";

const splitNoteDiary = (content) => {
  const text = String(content || "");
  const at = text.indexOf(NOTE_DIARY_MARK);
  if (at < 0) return null;
  return { raw: text.slice(0, at).trim(), diary: text.slice(at + NOTE_DIARY_MARK.length).trim() };
};

// Post body: plain post, or "Nhật ký" / "Raw" tabs when the note has a diary
const showNoteBody = (holder, content) => {
  const parts = splitNoteDiary(content);
  if (!parts || !parts.diary) {
    holder.innerHTML = renderNote(parts ? parts.raw : String(content || ""));
    watchGooglePhotos(holder);
    return;
  }
  holder.innerHTML = `
    <div class="diary-tabs editor-tabs" role="tablist">
      <button class="editor-tab active" role="tab" id="diary-tab-diary" aria-selected="true" aria-controls="diary-pane-diary">Nhật ký</button>
      <button class="editor-tab" role="tab" id="diary-tab-raw" aria-selected="false" aria-controls="diary-pane-raw">Raw</button>
    </div>
    <div class="diary-pane" id="diary-pane-diary" role="tabpanel">${renderNote(parts.diary)}</div>
    <div class="diary-pane" id="diary-pane-raw" role="tabpanel" hidden>${renderNote(parts.raw)}</div>`;
  const pick = (which) => {
    for (const tab of ["diary", "raw"]) {
      const on = tab === which;
      holder.querySelector(`#diary-tab-${tab}`).classList.toggle("active", on);
      holder.querySelector(`#diary-tab-${tab}`).setAttribute("aria-selected", String(on));
      holder.querySelector(`#diary-pane-${tab}`).hidden = !on;
    }
  };
  holder.querySelector("#diary-tab-diary").onclick = () => pick("diary");
  holder.querySelector("#diary-tab-raw").onclick = () => pick("raw");
  watchGooglePhotos(holder);
};

// Installed app (Add to Home screen): the service worker lets Android offer
// "Install app" and keeps the quick-capture page usable without signal.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => { });
  });
}
