/* The one app: the bar at the bottom of Home, Fellowship and EEG (Step 3 last), and a small burst of colour for a Done.
   A page names itself with <body data-app="home | fellow | eeg">. */
window.App = (() => {
  "use strict";
  const TABS = [["home", "./home.html", "🏠", "Home"], ["fellow", "./fellow.html", "🏥", "Fellowship"], ["eeg", "./eeg.html", "🧠", "EEG"], ["step3", "./home.html#step3", "📚", "Step 3"]];
  const here = document.body.dataset.app, bar = document.createElement("nav");
  bar.className = "appbar"; bar.setAttribute("aria-label", "My Fellowship app");
  bar.innerHTML = TABS.map(([k, href, icon, label]) => '<a href="' + href + '" data-t="' + k + '"' + (k === here ? ' aria-current="page"' : "") + '><i aria-hidden="true">' + icon + "</i><span>" + label + "</span></a>").join("");
  document.body.appendChild(bar);

  function burst(from) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !document.body.animate) return;
    const r = from.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, colors = ["#ff5a47", "#f5a300", "#00b86b", "#3b82ff", "#8b5cff", "#ff4f9a"];
    for (let i = 0; i < 26; i++) {
      const d = document.createElement("i"), a = Math.random() * 2 * Math.PI, far = 70 + Math.random() * 130;
      d.className = "bit"; d.style.cssText = "left:" + x + "px;top:" + y + "px;background:" + colors[i % colors.length];
      document.body.appendChild(d);
      d.animate([{ transform: "translate(-50%,-50%)", opacity: 1 }, { transform: "translate(" + Math.cos(a) * far + "px," + (Math.sin(a) * far + 60) + "px) rotate(" + (Math.random() * 720 - 360) + "deg)", opacity: 0 }], { duration: 700 + Math.random() * 500, easing: "cubic-bezier(.15,.7,.4,1)" }).onfinish = () => d.remove();
    }
  }
  return { burst };
})();
