import { el, toast } from "../../ui.js";
import { getUiPreferences, setUiPreferences } from "../../uiPreferences.js";

/* 「警大专用」设置卡（v0.305.0）：一个开关决定警大系插件（现在只有 cppu-notify 一个，
   但它注册了七个视图）在侧栏 / 命令面板 / 手机底栏直达到底出不出现。
   口径见 src/cppuStudentMode.js。

   为什么存进 uiPreferences 而不是插件 storage：这个闸管的是「界面里有没有这一串」，
   本质是界面偏好；写进插件自己的 storage 会在插件被删掉 / 重装时一起丢掉，而那正是
   用户最需要它还记着的时候（重装完不该又冒出来一整套警大页面）。 */
export function createCppuModeCard() {
  const on0 = getUiPreferences().cppuStudent === true;
  const state = el("span", { class: "plugin-switch-label" }, on0 ? "已开启" : "已关闭");
  const sw = el("button", {
    class: `switch${on0 ? " on" : ""}`,
    role: "switch",
    "aria-checked": String(on0),
    "aria-label": `${on0 ? "关闭" : "开启"}我是 CPPU 学生`,
    onclick: (event) => {
      const on = !event.currentTarget.classList.contains("on");
      event.currentTarget.classList.toggle("on", on);
      event.currentTarget.setAttribute("aria-checked", String(on));
      event.currentTarget.setAttribute("aria-label", `${on ? "关闭" : "开启"}我是 CPPU 学生`);
      state.textContent = on ? "已开启" : "已关闭";
      // 只写偏好：侧栏重绘与「正停在警大页面时被送回插件中心」都由 shell.js 里那条
      // tide:ui-preferences-changed 监听负责，这里不直接碰 DOM 导航（否则两条路径会打架）。
      setUiPreferences({ cppuStudent: on });
      toast(on ? "已显示警大相关页面" : "已隐藏警大相关页面（登录与数据都保留）");
    },
  });
  return el("div", { class: "card set-card" },
    el("h2", {}, "警大专用"),
    el("div", { class: "setting-row" }, el("b", {}, "我是 CPPU 学生"), state, sw),
    el("p", { class: "set-hint" }, "开启后侧栏出现「警大门户通知」及其各分类：通知、邮箱、一卡通、教务选课、成绩、考勤风险、自习室、校历、获奖名单等。下面的「警大登录设置」「警大获奖名单」也才有意义。"),
    el("p", { class: "set-hint" }, "关闭时这些页面整体从侧栏、命令面板和手机底栏隐藏，但插件照常加载 —— 已登录的账号与已同步的内容全部保留，重新打开立刻回来，不用再登录一次。"),
    el("p", { class: "set-hint" }, "只有中国人民警察大学的师生需要打开它。其他学校请用「学校通知网站」插件：输入公告网址自动识别抓取，同样支持登录、验证码与新公告转提醒。"));
}
