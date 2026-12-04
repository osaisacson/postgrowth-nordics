/* A small Obsidian-style force graph on canvas. No dependencies. */
(function () {
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  class Graph {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.onClick = opts.onClick || (() => {});
      this.t = { x: 0, y: 0, k: 1 };
      this.hover = null;
      this.drag = null;
      this.alpha = 1;
      this.running = false;
      this.labelZoom = opts.labelZoom || 0.55;
      // radial: the current node is pinned in the middle and everything else settles in rings by how
      // many steps away it is (the full map's "by location" view: network, countries, nodes, people).
      this.radial = !!opts.radial;
      this.spacious = !!opts.spacious; // full map: more room between nodes
      this.bindEvents();
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(canvas.parentElement);
      this.resize();
      this.setData(opts.nodes, opts.links, opts.current);
    }

    setData(nodes, links, current) {
      const old = new Map((this.nodes || []).map((n) => [n.id, n]));
      this.current = current;
      this.nodes = nodes.map((n, i) => {
        const o = old.get(n.id);
        const a = (i / Math.max(1, nodes.length)) * Math.PI * 2;
        const r = n.id === current ? 0 : 40 + Math.random() * 60;
        return Object.assign({}, n, {
          x: o ? o.x : Math.cos(a) * r,
          y: o ? o.y : Math.sin(a) * r,
          vx: 0,
          vy: 0,
        });
      });
      const byId = new Map(this.nodes.map((n) => [n.id, n]));
      this.byId = byId;
      this.links = links.map((l) => ({ source: byId.get(l.source), target: byId.get(l.target) })).filter((l) => l.source && l.target);
      // Steps from the centre (breadth-first), for the radial layout.
      this.depth = new Map();
      const centre = byId.get(current);
      if (this.radial && centre) {
        const adj = new Map(this.nodes.map((n) => [n.id, []]));
        for (const l of this.links) adj.get(l.source.id).push(l.target.id), adj.get(l.target.id).push(l.source.id);
        this.depth.set(centre.id, 0);
        const queue = [centre.id];
        while (queue.length) {
          const id = queue.shift();
          for (const nb of adj.get(id)) if (!this.depth.has(nb)) this.depth.set(nb, this.depth.get(id) + 1), queue.push(nb);
        }
        // Which first-ring node (e.g. country) each node hangs from, and how big each branch is, so the
        // branches can share the circle by size, however many there are.
        this.branchOf = new Map();
        for (const id of adj.get(centre.id)) this.branchOf.set(id, id);
        const order = [...this.depth.entries()].sort((x, y) => x[1] - y[1]);
        for (const [id, d] of order) {
          if (d < 2) continue;
          const up = adj.get(id).find((nb) => this.depth.get(nb) === d - 1 && this.branchOf.has(nb));
          if (up) this.branchOf.set(id, this.branchOf.get(up));
        }
        this.branchSize = new Map();
        for (const b of this.branchOf.values()) this.branchSize.set(b, (this.branchSize.get(b) || 0) + 1);
        const maxD = Math.max(1, ...this.depth.values());
        for (const n of this.nodes) if (!this.depth.has(n.id)) this.depth.set(n.id, maxD + 1);
        // Start each node on its ring, spread around, so the layout untangles quickly.
        const rings = new Map();
        for (const n of this.nodes) {
          const d = this.depth.get(n.id);
          if (!rings.has(d)) rings.set(d, []);
          rings.get(d).push(n);
        }
        for (const [d, list] of rings)
          list.forEach((n, i) => {
            if (old.has(n.id)) return;
            const a = (i / list.length) * Math.PI * 2 + d * 0.7;
            n.x = Math.cos(a) * d * this.ring;
            n.y = Math.sin(a) * d * this.ring;
          });
        centre.x = centre.y = 0;
      }
      this.degree = new Map();
      this.neighbors = new Map(this.nodes.map((n) => [n.id, new Set()]));
      for (const l of this.links) {
        this.degree.set(l.source.id, (this.degree.get(l.source.id) || 0) + 1);
        this.degree.set(l.target.id, (this.degree.get(l.target.id) || 0) + 1);
        this.neighbors.get(l.source.id).add(l.target.id);
        this.neighbors.get(l.target.id).add(l.source.id);
      }
      this.t = { x: 0, y: 0, k: 1 };
      this.userMoved = false;
      this.reheat(1);
    }

    get ring() {
      return 130;
    }

    radius(n) {
      if (n.home) return 13;
      const d = this.degree.get(n.id) || 0;
      return (n.id === this.current ? 6 : 3.5) + Math.min(6, Math.sqrt(d) * 1.1);
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.w = rect.width;
      this.h = rect.height;
      this.canvas.width = Math.max(1, rect.width * dpr);
      this.canvas.height = Math.max(1, rect.height * dpr);
      this.canvas.style.width = rect.width + 'px';
      this.canvas.style.height = rect.height + 'px';
      this.dpr = dpr;
      this.draw();
    }

    reheat(a) {
      this.alpha = Math.max(this.alpha, a);
      if (!this.running) {
        this.running = true;
        requestAnimationFrame(() => this.loop());
      }
    }

    loop() {
      if (!this.canvas.isConnected) {
        this.running = false;
        this.ro.disconnect();
        return;
      }
      this.tick();
      if (!this.userMoved) this.fit();
      this.draw();
      this.alpha *= 0.985;
      if (this.alpha > 0.005 || this.drag) requestAnimationFrame(() => this.loop());
      else this.running = false;
    }

    tick() {
      const nodes = this.nodes;
      const a = this.alpha;
      // repulsion
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const p = nodes[i], q = nodes[j];
          let dx = q.x - p.x, dy = q.y - p.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 0.5; }
          if (d2 > 250000) continue;
          const f = ((this.radial ? -2600 : this.spacious ? -4200 : -1800) * a) / d2;
          const d = Math.sqrt(d2);
          const fx = (dx / d) * f, fy = (dy / d) * f;
          p.vx += fx; p.vy += fy; q.vx -= fx; q.vy -= fy;
        }
      }
      // keep labels from overlapping: each node owns a box as wide as its label
      const lw = (n) => Math.min(150, 14 + String(n.label || '').length * 5.6);
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const p = nodes[i], q = nodes[j];
          const dx = q.x - p.x, dy = q.y - p.y;
          const ox = (lw(p) + lw(q)) / 2 - Math.abs(dx);
          const oy = 30 - Math.abs(dy);
          if (ox <= 0 || oy <= 0) continue;
          const push = 0.35 * Math.max(a, 0.25);
          if (oy < ox) {
            const m = (dy >= 0 ? 1 : -1) * oy * push;
            p.vy -= m; q.vy += m;
          } else {
            const m = (dx >= 0 ? 1 : -1) * ox * push;
            p.vx -= m; q.vx += m;
          }
        }
      }
      // springs
      for (const l of this.links) {
        const p = l.source, q = l.target;
        const dx = q.x - p.x, dy = q.y - p.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        // In radial mode, links between rings (parent and child) pull hardest; links within a ring are loose.
        let w = 1;
        if (this.radial && this.depth.has(p.id) && this.depth.has(q.id)) w = Math.abs(this.depth.get(p.id) - this.depth.get(q.id)) === 1 ? 1 : 0.2;
        const f = ((d - (this.radial ? 110 : this.spacious ? 140 : 95)) / d) * (this.radial ? 0.03 : 0.06) * a * w;
        p.vx += dx * f; p.vy += dy * f; q.vx -= dx * f; q.vy -= dy * f;
      }
      // Radial mode: the first ring (e.g. countries) shares the circle, each branch getting room by its
      // size, in the order they already sit in, so no side of the centre is left empty.
      const target = new Map();
      const sectors = new Map(); // first-ring node -> half the angle its branch may use
      if (this.radial && this.branchSize && this.branchSize.size > 1) {
        const ring1 = nodes.filter((n) => this.depth.get(n.id) === 1);
        const ang = (n) => Math.atan2(n.y, n.x);
        ring1.sort((p, q) => ang(p) - ang(q));
        const w = ring1.map((n) => 1 + Math.sqrt(this.branchSize.get(n.id) || 1));
        const total = w.reduce((x, y) => x + y, 0);
        // Keep the whole fan turned the way it already faces.
        let start = ang(ring1[0]) - (w[0] / total) * Math.PI;
        ring1.forEach((n, i) => {
          const mid = start + (w[i] / total) * Math.PI;
          target.set(n, mid);
          sectors.set(n, (w[i] / total) * Math.PI * 0.85);
          start += (w[i] / total) * Math.PI * 2;
        });
      }
      // gravity (or, in radial mode, a pull towards the node's ring) + integrate
      for (const n of nodes) {
        if (target.has(n) && n !== this.drag) {
          const tx = Math.cos(target.get(n)) * this.ring, ty = Math.sin(target.get(n)) * this.ring;
          n.vx += (tx - n.x) * 0.05 * Math.max(a, 0.3);
          n.vy += (ty - n.y) * 0.05 * Math.max(a, 0.3);
        }
        if (this.radial && this.depth.has(n.id)) {
          const d = this.depth.get(n.id);
          if (d === 0 && n !== this.drag) { n.x = n.y = n.vx = n.vy = 0; continue; }
          const r = Math.sqrt(n.x * n.x + n.y * n.y) || 1;
          const k = ((d * this.ring - r) / r) * 0.12 * a;
          n.vx += n.x * k;
          n.vy += n.y * k;
          // Sit in the same direction as the node(s) one ring in, so each country's branch fans out from it.
          let sx = 0, sy = 0;
          for (const id of this.neighbors.get(n.id)) {
            if (this.depth.get(id) !== d - 1) continue;
            const m = this.byId.get(id);
            const mr = Math.sqrt(m.x * m.x + m.y * m.y) || 1;
            sx += m.x / mr; sy += m.y / mr;
          }
          const sl = Math.sqrt(sx * sx + sy * sy);
          if (sl > 0 && d > 1) {
            const tx = (sx / sl) * d * this.ring, ty = (sy / sl) * d * this.ring;
            n.vx += (tx - n.x) * 0.02 * a;
            n.vy += (ty - n.y) * 0.02 * a;
          }
          // ...and stays inside its branch's share of the circle (e.g. a person by their country).
          const b = d > 1 && this.branchOf && this.byId.get(this.branchOf.get(n.id));
          const half = b && sectors.get(b);
          if (half) {
            let off = Math.atan2(n.y, n.x) - Math.atan2(b.y, b.x);
            off = Math.atan2(Math.sin(off), Math.cos(off));
            const over = Math.abs(off) - half;
            if (over > 0) {
              const r = Math.sqrt(n.x * n.x + n.y * n.y) || 1;
              const push = -Math.sign(off) * over * r * 0.08 * Math.max(a, 0.3);
              n.vx += (-n.y / r) * push;
              n.vy += (n.x / r) * push;
            }
          }
        } else {
          n.vx -= n.x * (this.spacious ? 0.006 : 0.012) * a;
          n.vy -= n.y * (this.spacious ? 0.006 : 0.012) * a;
        }
        if (n === this.drag) { n.vx = n.vy = 0; continue; }
        n.vx *= 0.6; n.vy *= 0.6;
        n.x += n.vx; n.y += n.vy;
      }
    }

    fit() {
      if (!this.nodes.length || !this.w) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of this.nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
      const pad = 60;
      const k = Math.min(1.3, Math.max(0.25, Math.min((this.w - pad * 2) / Math.max(1, x1 - x0), (this.h - pad * 2) / Math.max(1, y1 - y0))));
      this.t = { x: -(x0 + x1) / 2, y: -(y0 + y1) / 2, k };
    }

    toScreen(n) {
      return { x: this.w / 2 + (n.x + this.t.x) * this.t.k, y: this.h / 2 + (n.y + this.t.y) * this.t.k };
    }
    toWorld(px, py) {
      return { x: (px - this.w / 2) / this.t.k - this.t.x, y: (py - this.h / 2) / this.t.k - this.t.y };
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx || !this.nodes) return;
      const colNode = css('--graph-node') || '#3f9e6a';
      const colCurrent = css('--graph-current') || '#1d6b42';
      const colGhost = css('--graph-ghost') || '#b7d6c3';
      const colLine = css('--graph-line') || 'rgba(47,138,87,.3)';
      const colLineHi = css('--graph-line-hi') || 'rgba(47,138,87,.8)';
      const colText = css('--text-muted') || '#555';
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      const focus = this.hover;
      const nb = focus ? this.neighbors.get(focus.id) : null;

      for (const l of this.links) {
        const a = this.toScreen(l.source), b = this.toScreen(l.target);
        const hi = focus && (l.source === focus || l.target === focus);
        ctx.strokeStyle = hi ? colLineHi : colLine;
        ctx.globalAlpha = focus && !hi ? 0.35 : 1;
        ctx.lineWidth = hi ? 1.4 : 1;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const fontPx = Math.max(9, Math.min(13, 10 * this.t.k));
      ctx.font = `${fontPx}px ${css('--font') || 'system-ui, sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const n of this.nodes) {
        const p = this.toScreen(n);
        const r = this.radius(n) * Math.max(0.6, Math.min(1.6, this.t.k));
        const dim = focus && n !== focus && !nb.has(n.id);
        ctx.globalAlpha = dim ? 0.3 : 1;
        if (n.home) {
          // The network's logo: a pale halo, a green ring and a pale core.
          const s = r / 15;
          ctx.fillStyle = '#e8f9e9';
          ctx.beginPath(); ctx.arc(p.x, p.y, 15 * s, 0, Math.PI * 2); ctx.fill();
          ctx.lineWidth = 1.6 * s;
          ctx.fillStyle = '#84cb71'; ctx.strokeStyle = '#2bb274';
          ctx.beginPath(); ctx.arc(p.x, p.y, 11.5 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#e8f9e9'; ctx.strokeStyle = '#35b574';
          ctx.beginPath(); ctx.arc(p.x, p.y, 6 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else {
          ctx.fillStyle = n.ghost ? colGhost : n.id === this.current || n === focus ? colCurrent : n.color || colNode;
          ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        }
        const showLabel = this.t.k >= this.labelZoom || n === focus || n.id === this.current;
        if (showLabel) {
          ctx.fillStyle = n.textColor || colText;
          ctx.globalAlpha = dim ? 0.25 : 1;
          if (n.home) ctx.font = `600 ${fontPx + 1}px ${css('--font') || 'system-ui, sans-serif'}`;
          wrapText(ctx, n.label, p.x, p.y + r + 3, 120, fontPx + 2);
          if (n.home) ctx.font = `${fontPx}px ${css('--font') || 'system-ui, sans-serif'}`;
        }
      }
      ctx.globalAlpha = 1;
    }

    hit(px, py) {
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const n = this.nodes[i];
        const p = this.toScreen(n);
        const r = this.radius(n) * Math.max(0.6, Math.min(1.6, this.t.k)) + 4;
        if ((p.x - px) ** 2 + (p.y - py) ** 2 <= r * r) return n;
      }
      return null;
    }

    bindEvents() {
      const c = this.canvas;
      let pan = null, moved = false, down = null;
      const pos = (e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      c.addEventListener('pointerdown', (e) => {
        const p = pos(e);
        down = p; moved = false;
        const n = this.hit(p.x, p.y);
        c.setPointerCapture(e.pointerId);
        this.userMoved = true;
        if (n) { this.drag = n; this.reheat(0.3); }
        else pan = { x: p.x, y: p.y, tx: this.t.x, ty: this.t.y };
      });
      c.addEventListener('pointermove', (e) => {
        const p = pos(e);
        if (down && Math.hypot(p.x - down.x, p.y - down.y) > 3) moved = true;
        if (this.drag) {
          const w = this.toWorld(p.x, p.y);
          this.drag.x = w.x; this.drag.y = w.y;
          this.reheat(0.3);
        } else if (pan) {
          this.t.x = pan.tx + (p.x - pan.x) / this.t.k;
          this.t.y = pan.ty + (p.y - pan.y) / this.t.k;
          this.draw();
        } else {
          const h = this.hit(p.x, p.y);
          if (h !== this.hover) { this.hover = h; c.style.cursor = h && !h.ghost ? 'pointer' : 'grab'; this.draw(); }
        }
      });
      const up = (e) => {
        const p = pos(e);
        if (!moved) { const n = this.hit(p.x, p.y); if (n && !n.ghost) this.onClick(n); }
        this.drag = null; pan = null; down = null;
      };
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', () => { this.drag = null; pan = null; down = null; });
      c.addEventListener('pointerleave', () => { if (!this.drag && !pan) { this.hover = null; this.draw(); } });
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.userMoved = true;
        const p = pos(e);
        const before = this.toWorld(p.x, p.y);
        this.t.k = Math.min(4, Math.max(0.2, this.t.k * Math.exp(-e.deltaY * 0.0015)));
        const after = this.toWorld(p.x, p.y);
        this.t.x += after.x - before.x;
        this.t.y += after.y - before.y;
        this.draw();
      }, { passive: false });
    }
  }

  function wrapText(ctx, text, x, y, maxW, lh) {
    const words = String(text).split(' ');
    let line = '';
    let lines = 0;
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y + lines * lh);
        line = w; lines++;
        if (lines >= 2) { ctx.fillText(line + '…', x, y + lines * lh); return; }
      } else line = test;
    }
    ctx.fillText(line, x, y + lines * lh);
  }

  window.PGSGraph = Graph;
})();
