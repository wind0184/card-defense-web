const pageSize = 20;

export function setupDailyRanks() {
  const dialog = document.getElementById("daily-ranks");
  if (!dialog) return { connect() {}, signIn() {}, open() {}, finish() {} };
  const date = document.getElementById("daily-rank-date");
  const table = document.getElementById("daily-rank-entries");
  const status = document.getElementById("daily-rank-status");
  const personal = document.getElementById("daily-rank-personal");
  const refresh = document.getElementById("daily-rank-refresh");
  let firestore, db, uid, nickname, shownDay;
  let renderId = 0;
  const pending = new Map();
  const uploads = new Map();

  const entriesFor = day => firestore.collection(db, "dailyWaveRanks", day, "entries");
  const entryFor = day => firestore.doc(db, "dailyWaveRanks", day, "entries", uid);
  const pendingKey = day => `card-defense-daily-wave-rank:${uid}:${day}`;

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
    if (!firestore || !uid || !nickname || !readPending(day)) return Promise.resolve();
    if (uploads.has(day)) return uploads.get(day);
    const ref = entryFor(day);
    const job = (async () => {
      while (pending.has(day)) {
        const entry = pending.get(day);
        await firestore.runTransaction(db, async transaction => {
          const existing = (await transaction.get(ref)).data();
          if (!existing || entry.waves > existing.waves) {
            transaction.set(ref, { waves: entry.waves, nickname });
          } else if (existing.nickname !== nickname) {
            transaction.update(ref, { nickname });
          }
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
    personal.textContent = uid ? "" : "游客可以查看。用 Google 登录后，结算时自动提交已守住的波次。";
    status.textContent = "正在加载排行榜…";
    refresh.disabled = true;
    try {
      if (!firestore) throw new Error("not-ready");
      let uploadFailed = false;
      try { await submit(day); } catch { uploadFailed = true; }
      const result = await firestore.getDocsFromServer(
        firestore.query(entriesFor(day), firestore.orderBy("waves", "desc"), firestore.limit(pageSize)));
      const mine = uid ? (await firestore.getDocFromServer(entryFor(day))).data() : undefined;
      if (id !== renderId) return;
      for (let index = 0; index < result.docs.length; index++) {
        const doc = result.docs[index];
        const entry = doc.data();
        const own = uid === doc.id;
        const rank = index > 0 && result.docs[index - 1].data().waves === entry.waves ?
          table.lastElementChild.firstElementChild.textContent : String(index + 1);
        addRow([rank, own ? entry.nickname + "（你）" : entry.nickname, entry.waves + " 波"], own);
      }
      status.textContent = result.empty ? "这一天还没有成绩。" : "";
      if (mine) personal.textContent = "个人最佳 · 守住 " + mine.waves + " 波";
      else if (uid) personal.textContent = "每日关卡结算时会自动提交已守住的波次。";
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
    signIn(id, name) { uid = id; nickname = name; },
    open(day) {
      shownDay = day;
      if (!dialog.open) dialog.showModal();
      void load(day);
    },
    finish(day, waves) {
      if (!uid || !nickname || !Number.isInteger(waves) || waves < 1 || waves > 10) return;
      if ((readPending(day)?.waves ?? 0) < waves) savePending(day, { waves });
      void submit(day).catch(() => {});
    }
  };
}
