const maxTime = 3600000;
const pointsPerDurability = maxTime + 1;
const pageSize = 20;

function alias(id) {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return "玩家 " + (hash >>> 0).toString(16).slice(-6).toUpperCase().padStart(6, "0");
}

function formatTime(ms) {
  const deciseconds = Math.floor(ms / 100);
  const seconds = Math.floor(deciseconds / 10);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") + "." + deciseconds % 10;
}

function formatHealth(remaining) {
  return (remaining / 10).toFixed(1) + "%";
}

export function setupDailyRanks() {
  const dialog = document.getElementById("daily-ranks");
  const date = document.getElementById("daily-rank-date");
  const table = document.getElementById("daily-rank-entries");
  const status = document.getElementById("daily-rank-status");
  const personal = document.getElementById("daily-rank-personal");
  const refresh = document.getElementById("daily-rank-refresh");
  let firestore, db, uid, shownDay;
  let renderId = 0;
  const pending = new Map();
  const uploads = new Map();

  const entriesFor = day => firestore.collection(db, "dailyRanks", day, "entries");
  const entryFor = day => firestore.doc(db, "dailyRanks", day, "entries", uid);
  const pendingKey = day => `card-defense-daily-rank:${uid}:${day}`;

  function savePending(day, score) {
    if (score) pending.set(day, score);
    else pending.delete(day);
    try {
      if (score) localStorage.setItem(pendingKey(day), JSON.stringify(score));
      else localStorage.removeItem(pendingKey(day));
    } catch {
      // An in-memory score is still available during this session.
    }
  }

  function readPending(day) {
    if (pending.has(day) || !uid) return pending.get(day);
    try {
      const score = JSON.parse(localStorage.getItem(pendingKey(day)));
      if (score) pending.set(day, score);
    } catch {
      // A missing local backup leaves the cloud result available.
    }
    return pending.get(day);
  }

  function submit(day) {
    if (!firestore || !uid || !readPending(day)) return Promise.resolve();
    if (uploads.has(day)) return uploads.get(day);
    const ref = entryFor(day);
    const job = (async () => {
      while (pending.has(day)) {
        const entry = pending.get(day);
        await firestore.runTransaction(db, async transaction => {
          const existing = (await transaction.get(ref)).data();
          if (!existing || entry.score > existing.score)
            transaction.set(ref, entry);
        });
        if (pending.get(day) === entry) savePending(day, null);
      }
    })().finally(() => uploads.delete(day));
    uploads.set(day, job);
    return job;
  }

  function addRow(values, own) {
    const row = document.createElement("tr");
    if (own) row.className = "daily-rank-own";
    for (const text of values) {
      const cell = document.createElement("td");
      cell.textContent = text;
      row.appendChild(cell);
    }
    table.appendChild(row);
  }

  async function load(day) {
    const id = ++renderId;
    table.replaceChildren();
    date.textContent = day;
    personal.textContent = uid ? "" : "游客可以查看。用 Google 登录后通关即可上榜。";
    status.textContent = "正在加载排行榜…";
    refresh.disabled = true;
    try {
      if (!firestore) throw new Error("not-ready");
      let uploadFailed = false;
      try { await submit(day); } catch { uploadFailed = true; }
      const result = await firestore.getDocsFromServer(
        firestore.query(entriesFor(day), firestore.orderBy("score", "desc"), firestore.limit(pageSize)));
      const mine = uid ? (await firestore.getDocFromServer(entryFor(day))).data() : undefined;
      if (id !== renderId) return;
      for (let index = 0; index < result.docs.length; index++) {
        const doc = result.docs[index];
        const entry = doc.data();
        const own = uid === doc.id;
        const rank = index > 0 && result.docs[index - 1].data().score === entry.score ?
          table.lastElementChild.firstElementChild.textContent : String(index + 1);
        addRow([rank, own ? alias(doc.id) + "（你）" : alias(doc.id), formatHealth(entry.remaining), formatTime(entry.milliseconds)], own);
      }
      status.textContent = result.empty ? "这一天还没有通关成绩。" : "";
      if (mine) personal.textContent = "个人最佳 · " + formatHealth(mine.remaining) + " 耐久 · " + formatTime(mine.milliseconds);
      else if (uid) personal.textContent = "通关后会自动提交成绩。";
      if (uploadFailed) status.textContent = "本次成绩待同步，可点刷新重试。";
    } catch {
      if (id === renderId) status.textContent = "暂时加载不了排行榜，可点刷新重试。";
    } finally {
      if (id === renderId) refresh.disabled = false;
    }
  }

  document.getElementById("daily-rank-close").addEventListener("click", () => dialog.close());
  refresh.addEventListener("click", () => { if (shownDay) void load(shownDay); });
  dialog.addEventListener("close", () => {
    renderId++;
    document.getElementById("game").focus();
  });

  return {
    connect(api, database) { firestore = api; db = database; },
    signIn(id) { uid = id; },
    open(day) {
      shownDay = day;
      if (!dialog.open) dialog.showModal();
      void load(day);
    },
    finish(day, remaining, milliseconds) {
      if (!uid || !Number.isInteger(remaining) || remaining < 100 || remaining > 1000 ||
          !Number.isInteger(milliseconds) || milliseconds < 30000 || milliseconds > maxTime) return;
      const score = remaining * pointsPerDurability + maxTime - milliseconds;
      if ((readPending(day)?.score ?? -1) < score) savePending(day, { remaining, milliseconds, score });
      void submit(day).catch(() => {});
    }
  };
}
