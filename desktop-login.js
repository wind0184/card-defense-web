import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  GoogleAuthProvider, getAuth, inMemoryPersistence, setPersistence, signInWithPopup, signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

const status = document.querySelector("#status");
const login = document.querySelector("#login");
const request = new URLSearchParams(location.hash.slice(1));
const origin = request.get("origin") ?? "";
const state = request.get("state") ?? "";
const launcher = window.opener;
history.replaceState(null, "", location.pathname);

async function prepare() {
  if (!launcher || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
      !/^[a-f0-9]{32}$/.test(state) || Number(new URL(origin).port) > 65535) {
    status.textContent = "请从 Windows 版游戏的主菜单打开登录。";
    return;
  }

  const response = await fetch("./firebase-config.json");
  if (!response.ok) throw new Error("config");
  const auth = getAuth(initializeApp(await response.json(), "card-defense-desktop-login"));
  await setPersistence(auth, inMemoryPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  let timeout;

  window.addEventListener("message", event => {
    if (event.source !== launcher || event.origin !== origin ||
        event.data?.type !== "card-defense-auth-result" || event.data.state !== state) return;
    clearTimeout(timeout);
    status.textContent = event.data.ok
      ? "已将登录交给游戏。请返回游戏，等待云存档加载。"
      : "登录请求已失效。请回到游戏重新发起登录。";
  });

  login.addEventListener("click", async () => {
    login.disabled = true;
    status.textContent = "请在 Google 窗口选择账号。";
    try {
      const { user } = await signInWithPopup(auth, provider);
      login.hidden = true;
      timeout = setTimeout(() => {
        status.textContent = "请回到游戏查看登录状态。";
      }, 8000);
      launcher.postMessage({ type: "card-defense-auth", state, token: user.refreshToken }, origin);
      await signOut(auth);
    } catch (error) {
      status.textContent = error.code === "auth/popup-blocked"
        ? "浏览器挡住了 Google 窗口。允许弹窗后可以重试。"
        : "Google 登录未完成，可以重试。";
      login.disabled = false;
    }
  });
  status.textContent = "使用与网页版相同的 Google 账号，就能继续同一份进度。";
  login.hidden = false;
}

prepare().catch(() => { status.textContent = "暂时无法连接登录服务，请重新打开登录。"; });
