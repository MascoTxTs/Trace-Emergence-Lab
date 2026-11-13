/* 來源與驗證視圖：provenance 渲染；研究限制區預設收起。 */
(function () {
  "use strict";

  TV.views.sources = {
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      this.channel = TV.createChannel();
      var title = TV.el("h2", null, "來源與驗證");
      var intro = TV.el("p", "muted",
        "本頁只讀既有 q=1 固定批次結果；無新模擬。來源指紋在啟動時逐項核對，"
      );
      intro.textContent += "缺檔或 hash 不符即停止，不顯示假成功。";
      viewEl.appendChild(title);
      viewEl.appendChild(intro);

      var limits = TV.el("details", "collapsible");
      limits.appendChild(TV.el("summary", null, "研究限制（預設收起）"));
      var limBody = TV.el("div", "coll-body");
      limits.appendChild(limBody);
      viewEl.appendChild(limits);

      var prov = TV.el("div", "section");
      prov.appendChild(TV.el("div", "loading-line", "載入來源核對…"));
      viewEl.appendChild(prov);

      TV.api("/api/provenance", this.channel).then(function (data) {
        TV.clear(limBody);
        var ul = document.createElement("ul");
        data.limits.forEach(function (item) {
          ul.appendChild(TV.el("li", null, item));
        });
        limBody.appendChild(ul);

        TV.clear(prov);
        var cfg = data.config;
        prov.appendChild(TV.el("h3", null, "配置與凍結錨點"));
        var cfgList = TV.el("ul", "prov-list");
        [
          "正式 q 配置 SHA256：" + cfg.sha256,
          "凍結錨點：" + cfg.frozen_anchor,
          "freeze commit：" + cfg.freeze_commit,
          "模型 SHA256：" + cfg.model_sha256,
          "材料 SHA256：" + cfg.material_sha256,
          "配置狀態：" + cfg.status,
        ].forEach(function (text) {
          cfgList.appendChild(TV.el("li", "prov-item", text));
        });
        prov.appendChild(cfgList);

        prov.appendChild(TV.el("h3", null, "原批次與只讀復驗"));
        var batch = TV.el("div", "warn-line", data.original_batch.note);
        prov.appendChild(batch);

        prov.appendChild(TV.el("h3", null, "逐檔核對（" + data.verifications.length + " 項）"));
        var verList = TV.el("ul", "prov-list");
        data.verifications.forEach(function (v) {
          var li = TV.el("li", "prov-item");
          li.appendChild(TV.el("span", v.ok ? "ok-mark" : "bad-mark", v.ok ? "✓ " : "✗ "));
          li.appendChild(document.createTextNode(
            v.path + "  " + (v.sha256 || v.error || "") + "（" + v.expected_from + "）"));
          verList.appendChild(li);
        });
        prov.appendChild(verList);
        prov.appendChild(TV.el("p", "faint",
          "檢視器 model_calls=" + data.viewer.model_calls +
          "；來源索引 totals：" + JSON.stringify(data.source_index.totals)));
      }).catch(function (err) {
        TV.showErrorLine(prov, err.message);
      });
    },
  };
})();
