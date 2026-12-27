/* WAYNE ARCHIVE // LIVE GEOINT + DETECTIVE BOARD ENHANCEMENT
   Additive front-end layer. Existing PocketBase collections and records remain intact.
*/
(() => {
  "use strict";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MAP_IDS = ["gotham-map", "gotham-camera-map"];
  const VIEWBOX = { width: 1200, height: 800 };
  const LAYOUT_PREFIX = "wayne_caseboard_layout_v2:";
  const liveMapState = new WeakMap();
  let boardSaveTimer = null;

  const streetPaths = [
    // Bleake Island: dense industrial and Chinatown street grid.
    "M105 165 L500 245 M100 215 L485 295 M115 270 L465 340 M145 325 L420 385",
    "M165 95 L205 405 M235 85 L270 420 M305 80 L335 420 M375 105 L405 395 M445 135 L470 350",
    "M135 130 L475 360 M120 365 L470 150",
    // Founders Island: broad avenues and a denser downtown core.
    "M700 170 L1055 215 M690 235 L1065 285 M720 310 L1045 355 M760 380 L1015 425",
    "M760 100 L800 455 M845 105 L875 475 M930 115 L950 470 M1010 135 L1030 420",
    "M710 155 L1030 420 M700 400 L1035 155",
    // Miagani Island: curved central roads and neighborhood streets.
    "M450 485 L900 690 M465 560 L865 445 M490 635 L860 520 M535 700 L900 585",
    "M500 430 L560 735 M590 395 L650 770 M690 380 L735 770 M800 405 L825 735 M875 450 L900 675",
    "M460 575 L875 575 M515 470 L850 650"
  ];

  function svgEl(name, attrs = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function ensureViewport(svg) {
    if (!svg || svg.querySelector(":scope > g[data-wa-viewport]")) return svg?.querySelector(":scope > g[data-wa-viewport]");
    const viewport = svgEl("g", {"data-wa-viewport": "true"});
    const children = [...svg.childNodes];
    children.forEach(child => viewport.appendChild(child));
    svg.appendChild(viewport);
    return viewport;
  }

  function addStreetLayer(svg, viewport) {
    if (viewport.querySelector(".wa-atlas-streets")) return;
    const defs = svgEl("defs");
    const clipShapes = [
      "M120 115L360 72L505 155L530 265L470 355L315 430L150 365L92 235Z",
      "M735 95L990 125L1085 270L1045 420L920 505L770 430L675 275Z",
      "M520 430L690 365L845 420L930 570L865 730L690 785L500 710L430 565Z"
    ];
    const clipIds = clipShapes.map((d,index) => {
      const id = `${svg.id}-wa-clip-${index}`;
      const clip = svgEl("clipPath",{id});
      clip.appendChild(svgEl("path",{d}));
      defs.appendChild(clip);
      return id;
    });
    svg.appendChild(defs);
    const layer = svgEl("g", {class: "wa-atlas-streets", "aria-hidden": "true"});
    const blocks = [
      [[175,155],[250,145],[330,190],[190,235],[275,275],[365,300]],
      [[780,175],[870,190],[950,250],[820,300],[930,355]],
      [[550,500],[640,470],[730,520],[800,600],[620,650],[730,690]]
    ];
    for (let island=0; island<3; island++) {
      const group = svgEl("g",{"clip-path":`url(#${clipIds[island]})`});
      streetPaths.slice(island*3,island*3+3).forEach((d,index) => {
        group.appendChild(svgEl("path", {d, class: index === 0 ? "wa-street-major" : "wa-street-minor"}));
      });
      blocks[island].forEach(([x,y],i) => {
        group.appendChild(svgEl("rect", {x,y,width:i%3===0?18:12,height:i%3===0?12:9,rx:1,class:"wa-city-block"}));
      });
      layer.appendChild(group);
    }
    const firstIsland = viewport.querySelector(".atlas-island");
    if (firstIsland) viewport.insertBefore(layer,firstIsland);
    else viewport.appendChild(layer);
  }

  function addMapMarkers(svg, viewport) {
    let layer = viewport.querySelector(".wa-live-location-layer");
    if (!layer) {
      layer = svgEl("g", {class: "wa-live-location-layer"});
      viewport.appendChild(layer);
    }
    layer.replaceChildren();
    let locations = {};
    try {
      if (typeof state !== "undefined" && state.locations && typeof state.locations === "object") locations = state.locations;
    } catch (_) {}
    const rows = Object.values(locations).filter(row =>
      row && Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y))
    );
    rows.forEach((row, index) => {
      const group = svgEl("g", {
        class: "wa-live-location",
        transform: `translate(${Number(row.x)} ${Number(row.y)})`,
        tabindex: "0",
        role: "button",
        "aria-label": `Метка: ${row.note || row.district || "Локация"}`
      });
      group.appendChild(svgEl("circle", {r: 13, class: "wa-location-pulse"}));
      group.appendChild(svgEl("circle", {r: 5, class: "wa-location-core"}));
      const label = svgEl("text", {x: 17, y: -10});
      label.textContent = String(row.note || row.district || `MARKER ${index + 1}`).slice(0, 34);
      group.appendChild(label);
      group.addEventListener("click", event => {
        event.stopPropagation();
        const title = document.getElementById("district-title");
        const description = document.getElementById("district-description");
        if (title) title.textContent = row.note || row.district || "ПОЛЬЗОВАТЕЛЬСКАЯ МЕТКА";
        if (description) description.textContent = `Автор: ${row.user || "участник"} · ${row.date || "дата не указана"}`;
        const coords = document.getElementById("map-coordinates");
        if (coords) coords.textContent = `COORDINATES ${row.x}, ${row.y}`;
      });
      layer.appendChild(group);
    });
  }

  function applyTransform(svg, stateObj) {
    const viewport = stateObj.viewport;
    viewport.setAttribute("transform",
      `translate(${stateObj.tx} ${stateObj.ty}) translate(600 400) scale(${stateObj.scale}) translate(-600 -400)`
    );
    const zoomLabel = svg.parentElement?.querySelector(".wa-zoom-value");
    if (zoomLabel) zoomLabel.textContent = `${Math.round(stateObj.scale * 100)}%`;
  }

  function svgPoint(svg, clientX, clientY) {
    const point = svg.createSVGPoint();
    point.x = clientX; point.y = clientY;
    return point.matrixTransform(svg.getScreenCTM().inverse());
  }

  function attachMapControls(svg, stateObj) {
    const host = svg.closest(".gotham-map-frame, .camera-map-panel");
    if (!host || host.querySelector(".wa-map-controls")) return;
    const controls = document.createElement("div");
    controls.className = "wa-map-controls";
    controls.innerHTML = `
      <div class="wa-map-zoom">
        <button type="button" data-wa-zoom="out" aria-label="Уменьшить карту">−</button>
        <span class="wa-zoom-value">100%</span>
        <button type="button" data-wa-zoom="in" aria-label="Увеличить карту">+</button>
        <button type="button" data-wa-zoom="reset">СБРОС</button>
      </div>
      <span class="wa-map-live-state"><i></i> GEOINT ${typeof pb !== "undefined" && pb?.authStore?.isValid ? "CONNECTED" : "LOCAL VIEW"}</span>`;
    host.appendChild(controls);
    controls.addEventListener("click", event => {
      const button = event.target.closest("[data-wa-zoom]");
      if (!button) return;
      const action = button.dataset.waZoom;
      if (action === "reset") Object.assign(stateObj, {scale:1,tx:0,ty:0});
      else {
        const next = Math.max(1, Math.min(3.2, stateObj.scale * (action === "in" ? 1.2 : 1/1.2)));
        stateObj.scale = next;
      }
      applyTransform(svg, stateObj);
    });
  }

  function addMapLayerToggles(svg, stateObj) {
    const host = svg.closest(".gotham-map-frame, .camera-map-panel");
    if (!host || host.querySelector(".wa-map-layers")) return;
    const layers = document.createElement("div");
    layers.className = "wa-map-layers";
    layers.innerHTML = `
      <button type="button" class="is-active" data-wa-layer="streets">УЛИЦЫ</button>
      <button type="button" class="is-active" data-wa-layer="locations">МОИ МЕТКИ</button>`;
    host.appendChild(layers);
    layers.addEventListener("click", event => {
      const button = event.target.closest("[data-wa-layer]");
      if (!button) return;
      const key = button.dataset.waLayer;
      const target = key === "streets" ? stateObj.viewport.querySelector(".wa-atlas-streets") : stateObj.viewport.querySelector(".wa-live-location-layer");
      if (target) target.classList.toggle("is-hidden");
      button.classList.toggle("is-active");
    });
  }

  function enhanceMap(svgId) {
    const svg = document.getElementById(svgId);
    if (!svg || liveMapState.has(svg)) return;
    const viewport = ensureViewport(svg);
    if (!viewport) return;
    addStreetLayer(svg, viewport);
    addMapMarkers(svg, viewport);
    const stateObj = {viewport, scale:1, tx:0, ty:0, dragging:false, moved:false, startX:0, startY:0, tx0:0, ty0:0};
    liveMapState.set(svg, stateObj);
    attachMapControls(svg, stateObj);
    addMapLayerToggles(svg, stateObj);
    applyTransform(svg, stateObj);

    svg.addEventListener("wheel", event => {
      event.preventDefault();
      const p = svgPoint(svg, event.clientX, event.clientY);
      const old = stateObj.scale;
      const next = Math.max(1, Math.min(3.2, old * (event.deltaY < 0 ? 1.12 : 1/1.12)));
      const mapX = (p.x - 600 - stateObj.tx) / old + 600;
      const mapY = (p.y - 400 - stateObj.ty) / old + 400;
      stateObj.scale = next;
      stateObj.tx = p.x - 600 - (mapX - 600) * next;
      stateObj.ty = p.y - 400 - (mapY - 400) * next;
      applyTransform(svg, stateObj);
    }, {passive:false});

    svg.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.target.closest("[data-camera-id], .atlas-poi, .wa-live-location")) return;
      stateObj.dragging = true;
      stateObj.moved = false;
      stateObj.startX = event.clientX; stateObj.startY = event.clientY;
      stateObj.tx0 = stateObj.tx; stateObj.ty0 = stateObj.ty;
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("wa-map-panning");
    });
    svg.addEventListener("pointermove", event => {
      if (!stateObj.dragging) return;
      const dx = (event.clientX - stateObj.startX) * VIEWBOX.width / Math.max(1, svg.getBoundingClientRect().width);
      const dy = (event.clientY - stateObj.startY) * VIEWBOX.height / Math.max(1, svg.getBoundingClientRect().height);
      if (Math.abs(dx) + Math.abs(dy) > 3) stateObj.moved = true;
      stateObj.tx = stateObj.tx0 + dx;
      stateObj.ty = stateObj.ty0 + dy;
      applyTransform(svg, stateObj);
    });
    const finish = () => {
      stateObj.dragging = false;
      svg.classList.remove("wa-map-panning");
      if (stateObj.moved) {
        svg.dataset.waSuppressClick = "1";
        setTimeout(() => delete svg.dataset.waSuppressClick, 80);
      }
    };
    svg.addEventListener("pointerup", finish);
    svg.addEventListener("pointercancel", finish);
    svg.addEventListener("click", event => {
      if (svg.dataset.waSuppressClick === "1") {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
  }

  function refreshMapLayers() {
    MAP_IDS.forEach(id => {
      const svg = document.getElementById(id);
      const obj = svg && liveMapState.get(svg);
      if (svg && obj) addMapMarkers(svg, obj.viewport);
    });
  }

  function patchDistrictSelection() {
    const original = window.selectGothamLocation;
    if (typeof original !== "function" || original.__waPatched) return;
    const wrapped = function(id) {
      original(id);
      document.querySelectorAll("#gotham-map .atlas-island, #gotham-camera-map .atlas-island").forEach(node => {
        node.classList.toggle("is-selected", node.dataset.district === id);
      });
      document.querySelectorAll("#gotham-map .atlas-districts [data-district], #gotham-camera-map .atlas-districts [data-district]").forEach(node => {
        node.classList.toggle("is-selected", node.dataset.district === id);
      });
    };
    wrapped.__waPatched = true;
    window.selectGothamLocation = wrapped;
  }

  function defaultBoardPositions(count) {
    const positions = {0:{x:50,y:45}};
    const radius = count > 7 ? 37 : 34;
    for (let i=1;i<count;i++) {
      const angle = (Math.PI * 2 * (i-1) / Math.max(1,count-1)) - Math.PI/2;
      positions[i] = {x:50 + Math.cos(angle)*radius, y:45 + Math.sin(angle)*radius};
    }
    return positions;
  }

  function currentBoardRecords() {
    const select = document.getElementById("case-network-case");
    const caseId = select?.value;
    const record = (typeof state !== "undefined" ? state.investigations : []).find(item => item.id === caseId);
    if (!record) return null;
    const links = (typeof waRecordLinks !== "undefined" ? waRecordLinks : []).filter(link =>
      (link.source_collection === "investigations" && link.source_id === caseId) ||
      (link.target_collection === "investigations" && link.target_id === caseId)
    );
    const nodes = [{key:"investigations",id:record.id,title:record.title || record.id,label:"CASE FILE",core:true}];
    const seen = new Set([`investigations|${record.id}`]);
    links.forEach(link => {
      const isSource = link.source_collection === "investigations" && link.source_id === caseId;
      const key = isSource ? link.target_collection : link.source_collection;
      const id = isSource ? link.target_id : link.source_id;
      const stamp = `${key}|${id}`;
      if (seen.has(stamp)) return;
      seen.add(stamp);
      let title = id;
      try { title = waLinkedRecordTitle(key,id) || id; } catch (_) {}
      let label = key.toUpperCase();
      try { label = WA_LINKABLE[key]?.label || label; } catch (_) {}
      nodes.push({key,id,title,label,relation:link.label || "RELATED MATERIAL"});
    });
    return {caseId,record,nodes};
  }

  function localLayoutKey(caseId) { return LAYOUT_PREFIX + caseId; }
  function loadLocalLayout(caseId) {
    try { return JSON.parse(localStorage.getItem(localLayoutKey(caseId)) || "{}"); } catch (_) { return {}; }
  }
  function saveLocalLayout(caseId, positions) {
    try { localStorage.setItem(localLayoutKey(caseId), JSON.stringify(positions)); } catch (_) {}
  }

  async function loadBoardLayout(caseId) {
    let positions = loadLocalLayout(caseId);
    try {
      if (typeof pb !== "undefined" && pb?.authStore?.isValid) {
        const row = await pb.collection("caseboard_layouts").getFirstListItem(`investigation_id = "${String(caseId).replace(/"/g,"")}"`);
        const cloud = JSON.parse(row.layout_json || "{}");
        if (cloud && typeof cloud === "object") positions = cloud;
      }
    } catch (_) { /* Missing optional collection: local layout remains usable. */ }
    return positions;
  }

  async function persistBoardLayout(caseId, positions) {
    saveLocalLayout(caseId, positions);
    if (typeof pb === "undefined" || !pb?.authStore?.isValid || typeof currentAuthRecord === "undefined" || !currentAuthRecord?.id) return;
    try {
      const collection = pb.collection("caseboard_layouts");
      const filter = `investigation_id = "${String(caseId).replace(/"/g,"")}"`;
      let row = null;
      try { row = await collection.getFirstListItem(filter); } catch (_) {}
      const payload = {
        investigation_id: caseId,
        layout_json: JSON.stringify(positions),
        created_by: currentAuthRecord.id,
        updated_by: currentAuthRecord.id
      };
      if (row) await collection.update(row.id, payload);
      else await collection.create(payload);
    } catch (error) {
      console.info("Detective board layout is local until caseboard_layouts is installed.", error?.message || error);
    }
  }

  function renderDetectiveBoard() {
    const host = document.getElementById("case-network-nodes");
    const select = document.getElementById("case-network-case");
    if (!host || !select) return;
    const data = currentBoardRecords();
    if (!data) return;
    const {caseId,nodes,record} = data;
    const previous = host.dataset.caseId;
    if (previous !== caseId) host.dataset.caseId = caseId;
    const render = positions => {
      if (select.value !== caseId) return;
      const fallback = defaultBoardPositions(nodes.length);
      nodes.forEach((node,index) => { if (!positions[node.id]) positions[node.id] = positions[index] || fallback[index]; });
      host.classList.add("wa-detective-board");
      host.innerHTML = `<div class="wa-board-canvas" aria-label="Интерактивная доска расследования">
        <svg class="wa-board-connections" viewBox="0 0 1000 650" preserveAspectRatio="none" aria-hidden="true"></svg>
        <div class="wa-board-nodes"></div>
        <div class="wa-board-hint">ПЕРЕТАСКИВАЙ КАРТОЧКИ · НАЖМИ ДЛЯ ОТКРЫТИЯ ЗАПИСИ</div>
      </div>`;
      const canvas = host.querySelector(".wa-board-canvas");
      const nodeHost = host.querySelector(".wa-board-nodes");
      nodes.forEach((node,index) => {
        const pos = positions[node.id] || fallback[index];
        const card = document.createElement("button");
        card.type = "button";
        card.className = `wa-board-node${node.core?" is-core":""}`;
        card.dataset.nodeId = node.id;
        card.dataset.nodeKey = node.key;
        card.style.left = `${Math.max(4,Math.min(86,pos.x))}%`;
        card.style.top = `${Math.max(6,Math.min(82,pos.y))}%`;
        card.innerHTML = `<small>${escapeHTML(node.label)}</small><b>${escapeHTML(node.title)}</b>${node.core?'<span>ЦЕНТР РАССЛЕДОВАНИЯ</span>':`<i>${escapeHTML(node.relation || "RELATED")}</i>`}`;
        card.addEventListener("click", event => {
          if (card.dataset.dragged === "1") { delete card.dataset.dragged; return; }
          if (node.core) openLinkedRecord("investigations",node.id);
          else openLinkedRecord(node.key,node.id);
        });
        card.addEventListener("pointerdown", event => {
          if (event.button !== 0) return;
          event.preventDefault();
          const rect = canvas.getBoundingClientRect();
          const startX = event.clientX, startY = event.clientY;
          const left = parseFloat(card.style.left), top = parseFloat(card.style.top);
          card.setPointerCapture(event.pointerId);
          card.classList.add("is-dragging");
          const move = moveEvent => {
            const dx = (moveEvent.clientX-startX)/Math.max(1,rect.width)*100;
            const dy = (moveEvent.clientY-startY)/Math.max(1,rect.height)*100;
            if (Math.abs(dx)+Math.abs(dy)>0.5) card.dataset.dragged = "1";
            const x = Math.max(2,Math.min(88,left+dx)), y = Math.max(3,Math.min(84,top+dy));
            card.style.left = `${x}%`; card.style.top = `${y}%`;
            positions[node.id] = {x,y};
            drawLines();
          };
          const up = () => {
            card.classList.remove("is-dragging");
            card.removeEventListener("pointermove",move);
            card.removeEventListener("pointerup",up);
            card.removeEventListener("pointercancel",up);
            if (card.dataset.dragged === "1") {
              persistBoardLayout(caseId,positions);
              setTimeout(()=>delete card.dataset.dragged,120);
            }
          };
          card.addEventListener("pointermove",move);
          card.addEventListener("pointerup",up);
          card.addEventListener("pointercancel",up);
        });
        nodeHost.appendChild(card);
      });
      function drawLines() {
        const svg = host.querySelector(".wa-board-connections");
        svg.replaceChildren();
        const core = host.querySelector('.wa-board-node.is-core');
        if (!core) return;
        const cr = {x:parseFloat(core.style.left)/100*1000+7,y:parseFloat(core.style.top)/100*650+5};
        host.querySelectorAll(".wa-board-node:not(.is-core)").forEach(card => {
          const x = parseFloat(card.style.left)/100*1000+7, y = parseFloat(card.style.top)/100*650+5;
          svg.appendChild(svgEl("path",{d:`M ${cr.x} ${cr.y} Q ${(cr.x+x)/2} ${(cr.y+y)/2-25} ${x} ${y}`,class:"wa-board-link-line"}));
        });
      }
      drawLines();
    };
    loadBoardLayout(caseId).then(render).catch(()=>render({}));
    const title = document.getElementById("case-network-title");
    if (title) title.textContent = `ДЕЛО: ${record.title || record.id}`;
    const count = document.getElementById("case-network-count");
    if (count) count.textContent = `${nodes.length-1} СВЯЗЕЙ`;
  }

  function refreshAll() {
    MAP_IDS.forEach(enhanceMap);
    patchDistrictSelection();
    refreshMapLayers();
    renderDetectiveBoard();
  }

  document.addEventListener("DOMContentLoaded", () => {
    refreshAll();
    const baseOpenTab = window.openTab;
    if (typeof baseOpenTab === "function" && !baseOpenTab.__waLiveWrapped) {
      const wrappedOpenTab = function(tabName,...args) {
        const result = baseOpenTab.call(this,tabName,...args);
        if (tabName === "map" || tabName === "cameras") setTimeout(refreshMapLayers,0);
        if (tabName === "investigations") setTimeout(renderDetectiveBoard,0);
        return result;
      };
      wrappedOpenTab.__waLiveWrapped = true;
      window.openTab = wrappedOpenTab;
    }
    const baseLoadCloud = window.loadCloudCollections;
    if (typeof baseLoadCloud === "function" && !baseLoadCloud.__waLiveWrapped) {
      const wrappedLoadCloud = async function(...args) {
        const result = await baseLoadCloud.apply(this,args);
        refreshAll();
        return result;
      };
      wrappedLoadCloud.__waLiveWrapped = true;
      window.loadCloudCollections = wrappedLoadCloud;
    }
    const baseLoadExpansion = window.loadExpansionCollections;
    if (typeof baseLoadExpansion === "function" && !baseLoadExpansion.__waLiveWrapped) {
      const wrappedLoadExpansion = async function(...args) {
        const result = await baseLoadExpansion.apply(this,args);
        refreshAll();
        return result;
      };
      wrappedLoadExpansion.__waLiveWrapped = true;
      window.loadExpansionCollections = wrappedLoadExpansion;
    }
    const baseRenderCaseNetwork = window.renderCaseNetwork;
    if (typeof baseRenderCaseNetwork === "function" && !baseRenderCaseNetwork.__waBoardWrapped) {
      const wrappedRender = function(...args) {
        const result = baseRenderCaseNetwork.apply(this,args);
        const panel = document.getElementById("case-network-panel");
        if (panel && !panel.hidden) setTimeout(renderDetectiveBoard,0);
        return result;
      };
      wrappedRender.__waBoardWrapped = true;
      window.renderCaseNetwork = wrappedRender;
    }
    document.getElementById("case-network-case")?.addEventListener("change",renderDetectiveBoard);
    document.getElementById("case-network-toggle")?.addEventListener("click",()=>setTimeout(renderDetectiveBoard,0));
    document.getElementById("record-links-refresh")?.addEventListener("click",()=>setTimeout(renderDetectiveBoard,500));
    document.getElementById("map")?.addEventListener("click",()=>setTimeout(refreshMapLayers,100));
    document.getElementById("cameras")?.addEventListener("click",()=>setTimeout(refreshMapLayers,100));
    window.addEventListener("wayne:cloud-data-updated",refreshAll);
  });
  // Expose a harmless refresh hook for existing UI code and diagnostics.
  window.refreshWayneLiveSystems = refreshAll;
})();
