const firebaseCdn = "https://www.gstatic.com/firebasejs/13.4.0/";
const google = document.getElementById("google-profile");
const guest = document.getElementById("guest-profile");
const panel = document.getElementById("profiles");
const message = document.getElementById("profile-status");
const profileName = document.getElementById("profile-name");
const changeProfile = document.getElementById("change-profile");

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

function accountProfile(firestore, db, ref, initial, key) {
  const extraEndlessKey = key + ":extra-endless";
  const legacyEndlessCount = 3;
  let extraEndless = [];
  try {
    const saved = localStorage.getItem(extraEndlessKey);
    if (/^\d{1,10},\d{1,10}$/.test(saved || "")) extraEndless = saved.split(",");
  } catch {
    // Continue with the three records available in the shared cloud save.
  }

  function restoreEndless(save) {
    if (!save || typeof save.endless !== "string" || !extraEndless.length) return save;
    const waves = save.endless.split(",");
    return waves.length === legacyEndlessCount ? { ...save, endless: waves.concat(extraEndless).join(",") } : save;
  }

  function cloudEndless(endless, rememberExtra) {
    const waves = endless.split(",");
    if (rememberExtra && waves.length === legacyEndlessCount + 2) {
      extraEndless = waves.slice(legacyEndlessCount);
      try {
        localStorage.setItem(extraEndlessKey, extraEndless.join(","));
      } catch {
        // The shared three-map record can still be sent to the cloud.
      }
    }
    return waves.slice(0, legacyEndlessCount).join(",");
  }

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
    profileName.textContent = "正在同步";
    try {
      while (pending) {
        const save = pending;
        await firestore.runTransaction(db, async (transaction) => {
          const current = (await transaction.get(ref)).data();
          if ((current?.revision ?? 0) !== revision) throw new Error("save-conflict");
          transaction.set(ref, { ...save, revision: revision + 1 });
        });
        revision++;
        if (pending === save) pending = undefined;
        cache(pending);
      }
      profileName.textContent = "Google · 已同步";
    } catch (error) {
      conflict = error.message === "save-conflict";
      profileName.textContent = conflict ? "存档有更新，请刷新" : "云端同步待重试";
    } finally {
      syncing = false;
    }
  }

  const result = {
    save: restoreEndless(initial),
    write(workshop, endless) {
      pending = { workshop, endless: cloudEndless(endless, true) };
      cache(pending);
      void sync();
    }
  };
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    if (cached?.revision === revision && typeof cached.workshop === "string" &&
        typeof cached.endless === "string") {
      pending = { workshop: cached.workshop, endless: cloudEndless(cached.endless, true) };
      result.save = restoreEndless({ ...pending, revision });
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
      const ref = firestore.doc(db, "players", user.uid);
      const initial = (await firestore.getDocFromServer(ref)).data();
      const key = "card-defense-cloud:" + config.projectId + ":" + user.uid;
      window.cardDefenseCloudProfile = accountProfile(firestore, db, ref, initial, key);
      enterGame("Google · 云存档", start, () => authentication.signOut(auth));
    } catch (error) {
      const cancelled = error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request";
      message.textContent = cancelled ? "可以重新登录或以游客游玩。" : "登录或同步失败，可以重试或以游客游玩。";
      google.disabled = false;
      guest.disabled = false;
    }
  });
}

