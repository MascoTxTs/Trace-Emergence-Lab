/* 來源與驗證視圖：provenance 渲染；研究限制區預設收起。 */
(function () {
  "use strict";

  TV.views.sources = {
    render: function (viewEl, ctx) {
      viewEl.classList.add("fade-in");
      var title = TV.el("h2", null, "来源与验证");
      var intro = TV.el("p", "muted",
        "本页只读既有 q=1 固定批次结果；无新模拟。来源指纹在启动时逐项核对，"
      );
      intro.textContent += "缺档或 hash 不符即停止，不显示假成功。";
      viewEl.appendChild(title);
      viewEl.appendChild(intro);

      var limits = TV.el("details", "collapsible");
      limits.appendChild(TV.el("summary", null, "研究限制（默认收起）"));
      var limBody = TV.el("div", "coll-body");
      limits.appendChild(limBody);
      viewEl.appendChild(limits);

      var prov = TV.el("div", "section");
      prov.appendChild(TV.el("div", "loading-line", "加载来源核对…"));
      viewEl.appendChild(prov);

      ctx.api("/api/provenance", "provenance", null, function (data) {
        TV.clear(limBody);
        var ul = document.createElement("ul");
        var limNote = TV.el("p", "muted", "以下为后端只读 API 的原始说明（原始记录，未做繁简转换）：");
        limBody.appendChild(limNote);
        data.limits.forEach(function (item) {
          ul.appendChild(TV.el("li", null, item));
        });
        limBody.appendChild(ul);

        TV.clear(prov);
        var cfg = data.config;
        prov.appendChild(TV.el("h3", null, "配置与冻结锚点"));
        var cfgList = TV.el("ul", "prov-list");
        [
          "正式 q 配置 SHA256：" + cfg.sha256,
          "冻结锚点：" + cfg.frozen_anchor,
          "freeze commit：" + cfg.freeze_commit,
          "模型 SHA256：" + cfg.model_sha256,
          "材料 SHA256：" + cfg.material_sha256,
          "配置状态：" + cfg.status,
        ].forEach(function (text) {
          cfgList.appendChild(TV.el("li", "prov-item", text));
        });
        prov.appendChild(cfgList);

        prov.appendChild(TV.el("h3", null, "原批次与只读复验"));
        var batchNote = TV.el("p", "muted", "以下为后端只读 API 的原始说明（原始记录，未做繁简转换）：");
        prov.appendChild(batchNote);
        var batch = TV.el("div", "warn-line", data.original_batch.note);
        prov.appendChild(batch);

        prov.appendChild(TV.el("h3", null, "逐档核对（" + data.verifications.length + " 项）"));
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
          "查看器 model_calls=" + data.viewer.model_calls +
          "；来源索引 totals：" + JSON.stringify(data.source_index.totals)));
      }, function (err) {
        TV.showErrorLine(prov, err.message);
      });
    },
  };
})();
