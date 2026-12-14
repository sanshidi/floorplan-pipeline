/**
 * Local semantic post-process on CV/stub walls (no external key).
 * - Room rings via wall-workbench findRoomsFromWalls
 * - Temporary Chinese room names by area rank
 * - Heuristic door openings at wall gaps along shared edges
 * meta.engine becomes e.g. cv-hough-v1+semantic-post-v1
 */
'use strict';

const path = require('path');
const { WARNING } = require('./scale');

const POST_ID = 'semantic-post-v1';

const ROOM_NAMES = ['客厅', '卧室', '次卧', '书房', '厨房', '卫生间', '阳台', '储物', '餐厅', '衣帽间'];

function loadWorkbench() {
  // wall-workbench attaches to globalThis
  const wwPath = path.join(__dirname, '..', '..', '..', 'wall-workbench.js');
  require(wwPath);
  const ww = globalThis.WallWorkbench;
  if (!ww || typeof ww.findRoomsFromWalls !== 'function') {
    throw new Error('WallWorkbench.findRoomsFromWalls unavailable');
  }
  return ww;
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  }
  return Math.abs(a) / 2;
}

function centroid(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

function nameRooms(rooms) {
  const ranked = rooms.slice().sort((a, b) => (b.areaM2 || 0) - (a.areaM2 || 0));
  return ranked.map((r, i) => Object.assign({}, r, {
    id: r.id || ('r' + i),
    name: r.name && !/^房间\s*\d+$/.test(r.name) ? r.name : (ROOM_NAMES[i] || ('房间 ' + (i + 1))),
    at: r.at || centroid(r.poly),
    mat: r.mat || 'wood',
    counted: r.counted !== false,
  }));
}

// Both browser and service infer candidate openings only. The owner identifies the entry.
function guessDoorGaps(walls, existing=[]) {
  return loadWorkbench().doorGaps(walls,existing);
}

function enabled() {
  const v = process.env.SEMANTIC_POST;
  if (v === undefined || v === '') return true; // default ON
  return !/^(0|false|off|no)$/i.test(String(v).trim());
}

/**
 * @param {{ walls, openings?, rooms?, meta? }} result
 */
function applySemanticPost(result) {
  if (!result || !Array.isArray(result.walls) || !result.walls.length) return result;
  const baseEngine = (result.meta && result.meta.engine) || 'unknown';
  let rooms = Array.isArray(result.rooms) ? result.rooms.slice() : [];
  let openings = result.openings || { doors: [], wins: [] };
  const notes = [];

  const hasDoors = openings.doors && openings.doors.length;
  if (!hasDoors) {
    const guessed = guessDoorGaps(result.walls,openings.wins||[]);
    if (guessed.length) {
      openings = {
        doors: guessed,
        wins: openings.wins || [],
      };
      notes.push('doors-heuristic:' + guessed.length);
    }
  }

  try {
    const ww = loadWorkbench();
    const found = ww.findRoomsFromWalls(result.walls,{openings:[...(openings.doors||[]),...(openings.wins||[])]}) || [];
    if (found.length && (!rooms.length || rooms.length < found.length)) {
      rooms = found.map((r, i) => ({
        id: r.id || ('r' + i),
        name: r.name || ('房间 ' + (i + 1)),
        poly: r.poly,
        areaM2: r.areaM2 != null ? r.areaM2 : +(polyArea(r.poly) / 1e6).toFixed(2),
        at: r.at || centroid(r.poly),
        mat: r.mat || 'wood',
        counted: true,
      }));
      notes.push('rooms-from-rings:' + rooms.length);
    }
  } catch (e) {
    notes.push('rooms-skip:' + (e.message || e));
  }

  rooms = nameRooms(rooms);


  return {
    walls: result.walls,
    openings,
    rooms,
    meta: Object.assign({}, result.meta || {}, {
      engine: baseEngine + '+' + POST_ID,
      warning: WARNING,
      semanticPost: {
        id: POST_ID,
        notes,
        roomCount: rooms.length,
        doorCount: (openings.doors || []).length,
      },
      note: (result.meta && result.meta.note ? result.meta.note + '; ' : '')
        + 'semantic-post heuristic rooms/doors — draft must be reviewed',
    }),
  };
}

module.exports = {
  applySemanticPost,
  enabled,
  POST_ID,
  guessDoorGaps,
  nameRooms,
};
