import { setupDailyRanks } from "./daily-ranks.js?v=0.35.3";

const firebaseCdn = "https://www.gstatic.com/firebasejs/13.4.0/";
const google = document.getElementById("google-profile");
const guest = document.getElementById("guest-profile");
const panel = document.getElementById("profiles");
const message = document.getElementById("profile-status");
const profileName = document.getElementById("profile-name");
const changeProfile = document.getElementById("change-profile");
const dailyRanks = setupDailyRanks();
window.cardDefenseDailyRanks = dailyRanks;
const nicknameDialog = document.getElementById("nickname-dialog");
const maxNicknameLength = 16;

function validNickname(name) {
  return typeof name === "string" && name.trim().length > 0 &&
    Array.from(name).length <= maxNicknameLength;
}

async function chooseNickname(firestore, db, uid) {
  if (!nicknameDialog) return null;
  const ref = firestore.doc(db, "rankProfiles", uid);
  const existing = (await firestore.getDocFromServer(ref)).data()?.name;
  if (validNickname(existing)) return existing;

  const form = document.getElementById("nickname-form");
  const input = document.getElementById("nickname");
  const feedback = document.getElementById("nickname-feedback");
  const save = document.getElementById("nickname-save");
  const cancel = document.getElementById("nickname-cancel");
  let busy = false;
  return new Promise((resolve, reject) => {
    function close(name) {
      form.onsubmit = null;
      cancel.onclick = null;
      nicknameDialog.oncancel = null;
      nicknameDialog.close();
      if (name) resolve(name);
      else reject(new Error("nickname-cancelled"));
    }
    cancel.onclick = () => { if (!busy) close(null); };
    nicknameDialog.oncancel = event => {
      event.preventDefault();
      if (!busy) close(null);
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const name = input.value.trim();
      if (!validNickname(name)) {
        feedback.textContent = name ? "昵称最多 16 个字符。" : "请输入昵称。";
        return;
      }
      busy = input.disabled = save.disabled = cancel.disabled = true;
      feedback.textContent = "正在保存昵称…";
      try {
        const saved = await firestore.runTransaction(db, async transaction => {
          const current = (await transaction.get(ref)).data()?.name;
          if (validNickname(current)) return current;
          transaction.set(ref, { name });
          return name;
        });
        close(saved);
      } catch {
        feedback.textContent = "昵称暂时保存不了，请重试。";
      } finally {
        busy = input.disabled = save.disabled = cancel.disabled = false;
      }
    };
    form.reset();
    feedback.textContent = "";
    nicknameDialog.showModal();
    input.focus();
  });
}

function enterGame(name, start, signOut) {
  panel.hidden = true;
  profileName.textContent = name;
  changeProfile.hidden = false;
  changeProfile.textContent = signOut ? "退出 Google" : "切换身份";
  changeProfile.onclick = async () => {
    if (!window.confirm("切换身份会返回入口，当前关卡会结束。")) return;
    if (signOut) await signOut();
    location.reload();
  };
  start();
}

function legacyResearchSeed(save, key) {
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    if (cached?.revision === (save?.revision ?? 0) &&
        typeof cached.workshop === "string" && typeof cached.endless === "string") save = cached;

    const extra = localStorage.getItem(key + ":extra-endless");
    if (save && /^\d{1,10}(,\d{1,10}){2}$/.test(save.endless) && /^\d{1,10},\d{1,10}$/.test(extra || ""))
      return { ...save, endless: save.endless + "," + extra };
  } catch {
    // The cloud snapshot remains available when browser storage is restricted.
  }
  return save;
}

function accountProfile(firestore, db, ref, initial, key, legacy, nickname) {
  let revision = initial?.revision ?? 0;
  let pending;
  let syncing = false;
  let conflict = false;

  function cache(save) {
    try {
      if (save) localStorage.setItem(key, JSON.stringify({ ...save, revision }));
      else localStorage.removeItem(key);
    } catch {
      // Cloud saving can still run when browser storage is restricted.
    }
  }

  async function sync() {
    if (syncing || conflict || !pending) return;
    syncing = true;
    profileName.textContent = (nickname || "Google") + " · 正在同步";
    try {
      while (pending) {
        const save = pending;
        await firestore.runTransaction(db, async (transaction) => {
          const current = (await transaction.get(ref)).data();
          if ((current?.revision ?? 0) !== revision) throw new Error("save-conflict");
          transaction.set(ref, { ...save, revision: revision + 1 }, { merge: true });
        });
        revision++;
        if (pending === save) pending = undefined;
        cache(pending);
      }
      profileName.textContent = (nickname || "Google") + " · 已同步";
    } catch (error) {
      conflict = error.message === "save-conflict";
      profileName.textContent = conflict ? "存档有更新，请刷新" : "云端同步待重试";
    } finally {
      syncing = false;
    }
  }

  const result = {
    save: initial ?? legacy,
    write(workshop, endless) {
      pending = { workshop, endless };
      cache(pending);
      void sync();
    }
  };
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    if (cached?.revision === revision && typeof cached.workshop === "string" &&
        typeof cached.endless === "string") {
      pending = { workshop: cached.workshop, endless: cached.endless };
      result.save = { ...pending, revision, bonusResearch: initial?.bonusResearch };
      void sync();
    }
  } catch {
    // An unavailable local cache does not prevent using the cloud save.
  }
  window.addEventListener("online", sync);
  return result;
}

export function setupProfiles(start) {
  guest.addEventListener("click", () => enterGame("游客 · 本机存档", start), { once: true });
  prepareGoogle(start).catch(() => {
    message.textContent = "Google 登录暂不可用，可以先以游客游玩。";
  });
}

async function prepareGoogle(start) {
  const response = await fetch("./firebase-config.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("firebase-config");
  const config = await response.json();
  if (!config.apiKey || !config.projectId || !config.authDomain) throw new Error("firebase-config");
  const [app, authentication, firestore] = await Promise.all([
    import(firebaseCdn + "firebase-app.js"),
    import(firebaseCdn + "firebase-auth.js"),
    import(firebaseCdn + "firebase-firestore.js")
  ]);
  const firebase = app.initializeApp(config);
  const auth = authentication.getAuth(firebase);
  const db = firestore.getFirestore(firebase);
  await auth.authStateReady();
  dailyRanks.connect(firestore, db);
  google.disabled = false;
  if (auth.currentUser) google.textContent = "继续 Google 存档";
  google.addEventListener("click", async () => {
    google.disabled = true;
    guest.disabled = true;
    message.textContent = "正在连接 Google";
    try {
      const provider = new authentication.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const user = auth.currentUser || (await authentication.signInWithPopup(auth, provider)).user;
      const ref = firestore.doc(db, "researchPlayers", user.uid);
      const initial = (await firestore.getDocFromServer(ref)).data();
      const key = "card-defense-cloud:" + config.projectId + ":" + user.uid;
      const oldRef = firestore.doc(db, "players", user.uid);
      const legacy = initial ? undefined : legacyResearchSeed((await firestore.getDocFromServer(oldRef)).data(), key);
      const nickname = await chooseNickname(firestore, db, user.uid);
      window.cardDefenseCloudProfile = accountProfile(firestore, db, ref, initial, key + ":research", legacy, nickname);
      dailyRanks.signIn(user.uid, nickname);
      enterGame((nickname || "Google") + " · 云存档", start, () => authentication.signOut(auth));
    } catch (error) {
      const cancelled = error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request" ||
        error.message === "nickname-cancelled";
      message.textContent = cancelled ? "可以重新登录或以游客游玩。" : "登录或同步失败，可以重试或以游客游玩。";
      google.disabled = false;
      guest.disabled = false;
    }
  });
}

