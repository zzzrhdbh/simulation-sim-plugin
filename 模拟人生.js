window.RochePlugin.register({
  id: "simulation-sim",
  name: "模拟人生",
  version: "1.1.0",

  apps: [

    // =========================
    // 主演绎系统
    // =========================
    {
      id: "sim-home",
      name: "演绎",
      icon: "extension",

      async mount(container, roche) {

        container.innerHTML = `
          <div class="sim">
            <h2>模拟人生</h2>

            <div class="warn">
              每日仅可演绎一次｜AI多次调用
            </div>

            <button id="load">加载数据</button>
            <button id="run">开始演绎</button>

            <div id="log"></div>
          </div>
        `;

        const log = container.querySelector("#log");

        function logMsg(t) {
          log.innerHTML += `<div>${t}</div>`;
        }

        const sleep = (ms) => new Promise(r => setTimeout(r, ms));

        const today = () => new Date().toISOString().split("T")[0];

        let state = await roche.storage.get("sim_state") || {
          characters: [],
          npcs: [],
          worldbook: [],
          worldview: "",
          style: "",
          lastRunDate: null,
          summary: "",
          relations: {} // 👈 新增关系网
        };

        function pairKey(a, b) {
          return [a, b].sort().join("::");
        }

        function getRelation(a, b) {
          const k = pairKey(a, b);
          if (!state.relations[k]) state.relations[k] = 0;
          return state.relations[k];
        }

        function setRelation(a, b, v) {
          const k = pairKey(a, b);
          state.relations[k] = Math.max(-100, Math.min(100, v));
        }

        // =========================
        // 加载数据
        // =========================
        container.querySelector("#load").onclick = async () => {
          state.characters = await roche.character.list();

          state.worldbook = await roche.worldbook.getCategoryTree?.() 
            || await roche.worldbook.list();

          await roche.storage.set("sim_state", state);

          logMsg("✔ 数据加载完成");
        };

        // =========================
        // 主演绎
        // =========================
        container.querySelector("#run").onclick = async () => {

          if (state.lastRunDate === today()) {
            logMsg("今日已演绎");
            return;
          }

          if (!state.characters.length) {
            logMsg("无角色");
            return;
          }

          logMsg("开始演绎");

          const temp = 0.7;

          // =========================
          // 1. 世界事件
          // =========================
          await sleep(500);

          const world = await roche.ai.chat({
            temperature: temp,
            messages: [{
              role: "user",
              content: JSON.stringify({
                type: "world",
                characters: state.characters,
                worldbook: state.worldbook,
                style: state.style,
                worldview: state.worldview
              })
            }]
          });

          const worldEvent = world.text;
          logMsg("世界事件完成");

          // =========================
          // 2. 角色事件 + 关系变化
          // =========================
          let relationsUpdate = [];

          for (const c of state.characters) {

            await sleep(400);

            const mem = await roche.memory.getShortTerm({
              conversationId: c.conversationId,
              limit: 50
            });

            const res = await roche.ai.chat({
              temperature: temp,
              messages: [{
                role: "user",
                content: JSON.stringify({
                  type: "character",
                  name: c.name,
                  persona: c.persona || c.bio,
                  memory: mem,
                  world: worldEvent,
                  instruction: `
输出JSON：
{
  "events": ["2~3事件"],
  "relations": [
    {
      "target": "角色名",
      "delta": number(-10~10)
    }
  ]
}
`
                })
              }]
            });

            try {
              const data = JSON.parse(res.text);

              for (const r of (data.relations || [])) {
                const delta = Math.max(-10, Math.min(10, r.delta));

                relationsUpdate.push({
                  a: c.name,
                  b: r.target,
                  delta
                });
              }

            } catch {}

            logMsg(`👤 ${c.name} 完成`);
          }

          // =========================
          // 应用关系变化
          // =========================
          for (const r of relationsUpdate) {
            const old = getRelation(r.a, r.b);
            setRelation(r.a, r.b, old + r.delta);
          }

          logMsg("🔗 关系更新完成");

          // =========================
          // 3. NPC事件（单次）
          // =========================
          await sleep(500);

          const npcRes = await roche.ai.chat({
            temperature: temp,
            messages: [{
              role: "user",
              content: JSON.stringify({
                type: "npc",
                npcs: state.npcs,
                characters: state.characters.map(c => ({
                  name: c.name,
                  persona: c.persona || c.bio
                })),
                instruction: `
输出每个NPC对角色的态度（文字，可编辑）：
{
  "attitudes": [
    {
      "npc": "xxx",
      "targets": [
        { "character": "A", "attitude": "描述" }
      ]
    }
  ]
}
`
              })
            }]
          });

          try {
            const npcData = JSON.parse(npcRes.text);

            state.npcs.forEach((n, i) => {
              const found = npcData.attitudes?.find(a => a.npc === n.name);
              if (found) {
                n.attitudes = found.targets;
              }
            });

          } catch {}

          logMsg(" NPC态度完成");

          // =========================
          // 4. 总结
          // =========================
          await sleep(500);

          const summary = await roche.ai.chat({
            temperature: temp,
            messages: [{
              role: "user",
              content: JSON.stringify({
                type: "summary",
                world: worldEvent
              })
            }]
          });

          state.summary = summary.text;
          state.lastRunDate = today();

          await roche.storage.set("sim_state", state);

          logMsg("总结完成");

          // =========================
          // 写入记忆
          // =========================
          const ok = await roche.ui.confirm({
            title: "是否写入记忆？",
            message: "将摘要写入所有角色"
          });

          if (ok) {
            for (const c of state.characters) {
              await roche.memory.write({
                conversationId: c.conversationId,
                summaryText: state.summary,
                action: "一天的世界演绎",
                who: ["系统"],
                when: today(),
                where: "模拟系统",
                source: "simulation-sim"
              });
            }
          }

          roche.ui.toast("完成");
        };
      },

      async unmount(container) {
        container.replaceChildren();
      }
    },

    // =========================
    // NPC编辑 + 态度系统
    // =========================
    {
      id: "sim-npc",
      name: "NPC管理",
      icon: "settings",

      async mount(container, roche) {

        let state = await roche.storage.get("sim_state") || { npcs: [], characters: [] };

        container.innerHTML = `
          <div>
            <h3>NPC管理</h3>
            <button id="gen">生成NPC</button>
            <div id="list"></div>
          </div>
        `;

        const list = container.querySelector("#list");

        function render() {
          list.innerHTML = state.npcs.map((n, i) => `
            <div style="border:1px solid #ccc;margin:5px;padding:5px;">
              <input data-i="${i}" class="name" value="${n.name}" />
              <input data-i="${i}" class="bio" value="${n.bio}" />

              <div>态度：</div>
              ${
                (state.characters || []).map(c => {
                  const att = n.attitudes?.find(a => a.character === c.name)?.attitude || "";
                  return `<input data-npc="${i}" data-char="${c.name}" value="${att}" placeholder="${c.name}"/>`;
                }).join("")
              }

              <button data-i="${i}" class="del">删除</button>
            </div>
          `).join("");
        }

        render();

        container.querySelector("#gen").onclick = async () => {

          const res = await roche.ai.chat({
            messages: [{
              role: "user",
              content: JSON.stringify({
                type: "npc_gen",
                instruction: "生成3个NPC {name,bio}"
              })
            }]
          });

          try {
            const data = JSON.parse(res.text);
            state.npcs.push(...data.npcs);
          } catch {}

          await roche.storage.set("sim_state", state);
          render();
        };

        list.addEventListener("input", async (e) => {

          const i = e.target.dataset.i;
          if (i !== undefined) {
            state.npcs[i].name = list.querySelector(`input.name[data-i="${i}"]`).value;
            state.npcs[i].bio = list.querySelector(`input.bio[data-i="${i}"]`).value;
          }

          const npcIndex = e.target.dataset.npc;
          if (npcIndex !== undefined) {
            const char = e.target.dataset.char;
            const npc = state.npcs[npcIndex];

            if (!npc.attitudes) npc.attitudes = [];

            const found = npc.attitudes.find(a => a.character === char);
            if (found) {
              found.attitude = e.target.value;
            } else {
              npc.attitudes.push({
                character: char,
                attitude: e.target.value
              });
            }
          }

          await roche.storage.set("sim_state", state);
        });

        list.addEventListener("click", async (e) => {
          if (!e.target.classList.contains("del")) return;

          const i = e.target.dataset.i;
          state.npcs.splice(i, 1);

          await roche.storage.set("sim_state", state);
          render();
        });
      },

      async unmount(container) {
        container.replaceChildren();
      }
    }
  ]
});
