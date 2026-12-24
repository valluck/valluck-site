/**
 * Dependency-free pixel snow for websites. Import mountPixelSnow to start.
 *
 * @file
 */
/* global document, window, getComputedStyle, matchMedia, Image, requestAnimationFrame, cancelAnimationFrame */

"use strict";
/** Three silhouettes sampled in 4 px cells from the visible crop of Concept node 26:2020. */
const sourceMasks = [
    [
        '......#......', '....#...#....', '.....###.....', '#.#.......#.#', '..#...#...#..',
        '###.#.#.#.###', '...#.###.#...', '....#####....', '...#.###.#...', '###.#.#.#.###',
        '..#...#...#..', '#.#.......#.#', '.....###.....', '....#...#....', '......#......',
    ],
    [
        '......#......', '....#.#.#....', '.....#.#.....', '#.#...#...#.#', '.#....#....#.',
        '#.#...#...#.#', '...#.###.#...', '....##.##....', '...#.###.#...', '#.#...#...#.#',
        '.#....#....#.', '#.#...#...#.#', '.....#.#.....', '....#.#.#....', '......#......',
    ],
    [
        '......#......', '....#...#....', '.....###.....', '#.#...#...#.#', '..#.#.#.#.#..',
        '###..###..###', '...##...##...', '.#....#....#.', '...##...##...', '###..###..###',
        '..#.#.#.#.#..', '#.#...#...#.#', '.....###.....', '....#...#....', '......#......',
    ],
];
/** The local occupied cells of each of the three reference flakes. */
const SNOW_SHAPES = sourceMasks.map((mask) => mask.flatMap((row, y) => Array.from(row.matchAll(/#/g), ({ index: x }) => ({ x, y }))));
const flakeWidth = sourceMasks[0][0].length;
const entryRows = sourceMasks[0].length;
const maxSnowCoverage = 0.3;
/** The floor pile may reach this share of the screen height before it sinks from below. */
const maxFloorShare = 0.3;
/** Hidden columns on each side, wide enough to hold a whole flake entering with the wind. */
const sideMargin = flakeWidth;
/** Creates an empty snow scene, which will start spawning on its first step. */
function createSnow(columns, rows, options) {
    const stride = columns + 2 * sideMargin;
    const size = stride * (rows + entryRows);
    return {
        columns, rows, stride, options, stepMs: stepFor(options),
        random: options.random, flakes: [], particles: [], occupancy: new Uint8Array(size),
        terrain: new Uint8Array(size), underside: new Uint8Array(size), slope: new Int8Array(size),
        clockMs: 0, remainderMs: 0, spawnAfterMs: 0, trimAfterMs: undefined,
        // Buried settled cells sleep here, keyed by grid index. They stay in the occupancy
        // grid and in the baked pile image, but the simulation no longer steps them.
        sleepers: new Map(), bakeChanges: [], rebake: true, limitAfterMs: 0,
    };
}
/**
 * How many cells may settle. Besides the option, piles may cover at most maxSnowCoverage of
 * the screen: on a phone with large cells the screen holds few cells, and full piles there
 * would leave no room for falling snow.
 */
function settledLimit(model) {
    return Math.min(model.options.maxSettled, Math.floor(model.columns * model.rows * maxSnowCoverage));
}
/** Total number of cells on the ground or in the air as loose pixels, asleep or awake. */
function cellTotal(model) {
    return model.particles.length + model.sleepers.size;
}
/** Records a grid cell whose baked pile colour may have changed. */
function markBaked(model, index) {
    if (model.rebake) return;
    if (model.bakeChanges.length > 65536) {
        model.rebake = true;
        model.bakeChanges.length = 0;
    } else {
        model.bakeChanges.push(index);
    }
}
/** Wakes the sleeping cell at a position, if any, and returns it. */
function wakeAt(model, x, y) {
    if (x < 0 || x >= model.columns || y < -entryRows || y >= model.rows) return undefined;
    const index = cellIndex(model, x, y);
    const particle = model.sleepers.get(index);
    if (!particle) return undefined;
    model.sleepers.delete(index);
    markBaked(model, index);
    return particle;
}
/** Wakes every sleeping cell, for the rare operations that rearrange whole piles. */
function wakeAll(model) {
    if (!model.sleepers.size) return;
    for (const particle of model.sleepers.values()) model.particles.push(particle);
    model.sleepers.clear();
    model.rebake = true;
    model.bakeChanges.length = 0;
}
/** Fall speed in CSS px per second: a slow drift when calm, fast in a blizzard. */
function fallSpeed(storm) {
    return 40 + 360 * storm;
}
/** Duration of one simulation step: one cell of fall at the current storm strength. */
function stepFor(options) {
    return options.cellSize * 1000 / fallSpeed(options.storm);
}
/** How much of the turning storm wind blows, 0 when calm. It builds up past a light snowfall. */
function stormWind(storm) {
    const t = Math.min(1, Math.max(0, (storm - 0.3) / 0.7));
    return t * t * (3 - 2 * t);
}
/** Returns the grid index of a coordinate already known to be in bounds. */
function cellIndex(model, x, y) {
    return (y + entryRows) * model.stride + x + sideMargin;
}
/** Reports whether a cell lies outside the scene or inside a marked obstacle. */
function blockedByTerrain(model, x, y) {
    return x < 0 || x >= model.columns || y < -entryRows || y >= model.rows
        || model.terrain[cellIndex(model, x, y)] === 1;
}
/** Checks terrain first so out-of-bounds indices cannot alias a different row. */
function blocked(model, occupied, x, y) {
    return blockedByTerrain(model, x, y) || occupied[cellIndex(model, x, y)] !== 0;
}
/** Flying shapes only collide with terrain or settled snow. The side margins are open air. */
function fits(model, occupied, flake, x, y) {
    return flake.mask.every((point) => {
        const column = x + point.x;
        const row = y + point.y;
        if (column < -sideMargin || column >= model.columns + sideMargin || row < -entryRows || row >= model.rows)
            return false;
        if (column < 0 || column >= model.columns)
            return true;
        return model.terrain[cellIndex(model, column, row)] !== 1 && occupied[cellIndex(model, column, row)] !== 2;
    });
}
/** Reports whether a whole flake at this column stays inside the viewport. */
function insideView(model, flake, x) {
    return flake.mask.every((point) => x + point.x >= 0 && x + point.x < model.columns);
}
/**
 * Creates a loose cell. Every cell carries the same fields from the start, and cleared
 * fields are set to undefined rather than deleted, so the engine keeps one fast object
 * shape for tens of thousands of cells.
 */
function createParticle(x, y, shade) {
    return {
        x, y, kind: 'loose', shade, splash: undefined,
        tumbleUntil: undefined, tumbleAt: undefined, tumblePace: undefined, tumbleSide: undefined,
        swayAt: undefined, liftUntil: undefined, liftShare: undefined, liftRemainder: undefined,
        scrollCovered: undefined,
    };
}
/** Reserves separate landing slots, lifting overlapping fragments within their columns. */
function releaseFlake(model, occupied, flake) {
    const strips = [];
    for (const point of flake.mask) {
        const x = flake.x + point.x;
        let y = flake.y + point.y;
        while (!blockedByTerrain(model, x, y) && occupied[cellIndex(model, x, y)])
            y--;
        // Keep fragments in the same open column; a packed column can overflow at its boundary.
        if (blockedByTerrain(model, x, y))
            continue;
        occupied[cellIndex(model, x, y)] = 1;
        const particle = createParticle(x, y, flake.shade);
        if (flake.hitSide) {
            // A side impact shatters the flake into horizontal strips. Each strip rebounds
            // off the wall at its own speed, and each pixel in it a little faster or slower,
            // so the flake streaks apart instead of moving as one piece.
            strips[point.y] ??= 0.35 + model.random() * 1.6;
            particle.splash = {
                vx: -flake.hitSide * strips[point.y] * (0.75 + model.random() * 0.5),
                vy: 0.15 + model.random() * 0.6,
                cx: 0, cy: 0,
                steps: 6 + Math.floor(model.random() * 16),
            };
        }
        model.particles.push(particle);
    }
}
/** Moves one shattered pixel along its own rebound and ends the rebound once it has slowed. */
function splashStep(model, occupied, particle) {
    const splash = particle.splash;
    splash.cx += splash.vx;
    splash.cy += splash.vy;
    splash.vx *= 0.86;
    splash.vy = Math.min(1, splash.vy + 0.07);
    while (Math.abs(splash.cx) >= 1) {
        const side = Math.sign(splash.cx);
        splash.cx -= side;
        if (blocked(model, occupied, particle.x + side, particle.y)) {
            splash.vx = 0;
            splash.cx = 0;
            break;
        }
        particle.x += side;
    }
    let landed = false;
    if (splash.cy >= 1) {
        splash.cy -= 1;
        if (blocked(model, occupied, particle.x, particle.y + 1))
            landed = true;
        else
            particle.y++;
    }
    if (--splash.steps <= 0 || (landed && Math.abs(splash.vx) < 0.2)) {
        particle.splash = undefined;
        return false;
    }
    return true;
}
/**
 * Safety cap for piles on obstacles, which never sink: 40% of the screen, and never below one
 * flake. The floor pile sinks from below before it gets this tall.
 */
function maxPileRows(model) {
    return Math.max(entryRows, Math.floor(model.rows * 0.4));
}
/** Counts settled cells straight below a cell, up to the pile limit. */
function pileDepth(model, occupied, x, y) {
    const limit = maxPileRows(model);
    let depth = 0;
    while (depth < limit && y + depth + 1 < model.rows && occupied[cellIndex(model, x, y + depth + 1)] === 2)
        depth++;
    return depth;
}
/** A diagonal slide needs clear side and destination cells. */
function canSlide(model, occupied, x, y) {
    return !blocked(model, occupied, x, y) && !blocked(model, occupied, x, y + 1);
}
/** An exposed surface needs a pile beneath it before it can shed snow. */
function isPileTop(model, occupied, x, y) {
    if (y + 3 >= model.rows || blocked(model, occupied, x, y - 1))
        return false;
    for (let depth = 1; depth <= 3; depth++) {
        if (occupied[cellIndex(model, x, y + depth)] !== 2)
            return false;
    }
    return true;
}
/** A packed side can give way into the open space beneath a marked obstacle. */
function isUnderCardEdge(model, occupied, x, y, side) {
    const target = x + side;
    return target >= 0 && target < model.columns && model.underside[cellIndex(model, target, y)] === 1
        && occupied[cellIndex(model, x, y - 1)] === 2
        && occupied[cellIndex(model, x, y - 2)] === 2;
}
/** Allows weak patches to release on shallower drops than cohesive patches. */
function canRelease(model, occupied, particle, side, pileTop, loneTip) {
    const { x, y, shade } = particle;
    const underEdge = isUnderCardEdge(model, occupied, x, y, side);
    if ((!pileTop && !underEdge && !loneTip) || !canSlide(model, occupied, x + side, y))
        return false;
    const drop = loneTip || underEdge ? 2 : 2 + Math.floor(shade * 4);
    for (let depth = 2; depth < drop; depth++) {
        if (blocked(model, occupied, x + side, y + depth))
            return false;
    }
    return true;
}
/** Drops or slides loose cells in bottom-first order, reserving each destination immediately. */
function moveParticles(model, occupied) {
    const preferredSide = Math.floor(model.clockMs / model.stepMs) % 2 === 0 ? 1 : -1;
    // Pixels falling through open air scatter a little and ride the storm wind, so snow
    // shed from an edge spreads into a wisp instead of a single straight column.
    const airWind = stormWind(model.options.storm) * blizzardWind(model.clockMs);
    const scatter = Math.min(0.85, 0.12 + 0.35 * Math.abs(airWind));
    sortBottomFirst(model);
    const step = (particle) => {
        const { x, y } = particle;
        if (isAtRest(model, occupied, particle)) {
            // Same outcome as the full rules below for a cell buried in a pile: it stays.
            // It goes to sleep until a neighbouring cell frees up.
            if (model.options.meltInterval > 0)
                model.trimAfterMs ??= model.clockMs + model.options.meltInterval;
            const index = cellIndex(model, x, y);
            model.sleepers.set(index, particle);
            markBaked(model, index);
            return asleep;
        }
        if (particle.tumbleUntil !== undefined && model.clockMs >= particle.tumbleUntil
            && (particle.kind === 'settled' || particle.tumblePace === undefined)) {
            particle.tumbleUntil = undefined;
            particle.liftUntil = undefined;
            particle.liftShare = undefined;
            particle.liftRemainder = undefined;
            particle.tumblePace = undefined;
            particle.tumbleAt = undefined;
            particle.tumbleSide = undefined;
            particle.swayAt = undefined;
            particle.scrollCovered = undefined;
        }
        if (particle.tumbleAt !== undefined && model.clockMs < particle.tumbleAt) return true;
        occupied[cellIndex(model, x, y)] = 0;
        // A rebounding pixel spends its turn on the rebound and falls normally afterwards.
        if (particle.splash) {
            splashStep(model, occupied, particle);
            occupied[cellIndex(model, particle.x, particle.y)] = 1;
            return true;
        }
        const tumbleSide = model.clockMs >= (particle.swayAt ?? Infinity) ? particle.tumbleSide : 0;
        if (particle.tumblePace) {
            particle.liftUntil = 0;
            particle.tumbleAt = model.clockMs + model.stepMs * particle.tumblePace;
            if (tumbleSide) particle.swayAt = model.clockMs + 36 + particle.tumblePace * 12;
        }
        if (tumbleSide && canSlide(model, occupied, x + tumbleSide, y)) {
            particle.x += tumbleSide;
            particle.y++;
            particle.kind = 'loose';
        } else if (!blocked(model, occupied, x, y + 1)) {
            if (model.random() < scatter) {
                const drift = Math.abs(airWind) > 0.15 ? Math.sign(airWind) : (model.random() < 0.5 ? -1 : 1);
                if (canSlide(model, occupied, x + drift, y)) particle.x += drift;
            }
            particle.y++;
            particle.kind = 'loose';
        }
        else {
            // A pixel touching the downhill edge of a folder follows its actual sloped silhouette.
            const downhill = model.slope[cellIndex(model, x, y)];
            if (downhill && !blocked(model, occupied, x + downhill, y)) {
                particle.x += downhill;
                if (!blocked(model, occupied, particle.x, y + 1)) particle.y++;
                particle.kind = 'loose';
                occupied[cellIndex(model, particle.x, particle.y)] = 1;
                return true;
            }
            let side = 0;
            if (particle.kind === 'settled') {
                const pileTop = isPileTop(model, occupied, x, y);
                const loneTip = !blocked(model, occupied, x, y - 1)
                    && (x <= 0 || occupied[cellIndex(model, x - 1, y)] !== 2)
                    && (x >= model.columns - 1 || occupied[cellIndex(model, x + 1, y)] !== 2);
                if (canRelease(model, occupied, particle, preferredSide, pileTop, loneTip))
                    side = preferredSide;
                else if (canRelease(model, occupied, particle, -preferredSide, pileTop, loneTip))
                    side = -preferredSide;
            }
            if (side === 0) {
                // A cell stopped wholly above the viewport cannot contribute to a visible pile.
                if (y < 0)
                    return false;
                // Piles stop growing at a fixed height. Without it a pile on an obstacle can
                // climb to the top of a small screen, and new flakes break as soon as they appear.
                if (pileDepth(model, occupied, x, y) >= maxPileRows(model))
                    return false;
                particle.kind = 'settled';
                if (model.options.meltInterval > 0)
                    model.trimAfterMs ??= model.clockMs + model.options.meltInterval;
            }
            else {
                particle.x += side;
                particle.y++;
                particle.kind = 'loose';
            }
        }
        occupied[cellIndex(model, particle.x, particle.y)] = particle.kind === 'settled' ? 2 : 1;
        return true;
    };
    // A cell that leaves its place wakes the sleepers above and below it. The one above
    // would come later in this bottom-first pass, so it moves now: a buried column falls
    // together, as it would if it had been awake. The one below has had its turn.
    const woken = [];
    const handle = (particle) => {
        const { x, y, kind } = particle;
        const result = step(particle);
        if (result === asleep) return result;
        const moved = !result || particle.x !== x || particle.y !== y;
        if (moved) {
            const below = wakeAt(model, x, y + 1);
            if (below) woken.push(below);
            const above = wakeAt(model, x, y - 1);
            if (above && handle(above) === true) woken.push(above);
        }
        // A cell that newly settles covers the baked cell beneath it.
        if (result === true && particle.kind === 'settled' && (moved || kind !== 'settled')
            && particle.y + 1 < model.rows) {
            markBaked(model, cellIndex(model, particle.x, particle.y + 1));
        }
        return result;
    };
    // Compact in place: a fresh array per step would churn the garbage collector.
    const { particles } = model;
    let kept = 0;
    for (const particle of particles) {
        if (handle(particle) === true)
            particles[kept++] = particle;
    }
    particles.length = kept;
    for (const particle of woken) particles.push(particle);
}
/** Returned by a particle step when the cell went to sleep in a pile. */
const asleep = 'asleep';
/**
 * Orders cells bottom row first, keeping the previous order within a row. This is the order
 * a stable sort by descending y gives, in linear time.
 */
function sortBottomFirst(model) {
    const { particles } = model;
    const rows = model.rows + entryRows;
    if (model.rowStarts?.length !== rows + 1) {
        model.rowStarts = new Uint32Array(rows + 1);
        model.sorted = [];
    }
    const starts = model.rowStarts;
    starts.fill(0);
    for (const particle of particles)
        starts[model.rows - particle.y]++;
    for (let row = 1; row <= rows; row++)
        starts[row] += starts[row - 1];
    const sorted = model.sorted;
    sorted.length = particles.length;
    for (let i = particles.length - 1; i >= 0; i--)
        sorted[--starts[model.rows - particles[i].y]] = particles[i];
    model.sorted = particles;
    model.particles = sorted;
}
/**
 * A settled cell with something above and below it cannot fall, slide off a pile top or
 * shed as a lone tip. Only the open space under an obstacle edge beside it could pull it
 * away, so without such an edge it is at rest for this step.
 */
function isAtRest(model, occupied, particle) {
    if (particle.kind !== 'settled' || particle.tumbleUntil !== undefined || particle.tumbleAt !== undefined || particle.tumblePace !== undefined
        || particle.swayAt !== undefined || particle.splash || particle.y < 0)
        return false;
    const { x, y } = particle;
    if (!blocked(model, occupied, x, y + 1) || !blocked(model, occupied, x, y - 1))
        return false;
    const index = cellIndex(model, x, y);
    if (model.slope[index]) return false;
    return !(x > 0 && model.underside[index - 1]) && !(x < model.columns - 1 && model.underside[index + 1]);
}
/** Moves a flake one row and up to maxGustColumns columns, returning false at its first impact. */
function moveFlake(model, occupied, flake, wind) {
    if (!fits(model, occupied, flake, flake.x, flake.y))
        return false;
    flake.drift += wind;
    const open = stormWind(model.options.storm) > 0;
    for (let moved = 0; Math.abs(flake.drift) >= 1 && moved < maxGustColumns; moved++) {
        const direction = Math.sign(flake.drift);
        flake.drift -= direction;
        const x = flake.x + direction;
        // Calm snow is clipped at the side edges; a blizzard carries flakes through them.
        // Impacts with obstacles or snow break the flake. Out past the margin it breaks unseen.
        if (open || insideView(model, flake, x)) {
            if (!fits(model, occupied, flake, x, flake.y)) {
                flake.hitSide = direction;
                return false;
            }
            flake.x = x;
        }
    }
    flake.drift = Math.max(-1, Math.min(1, flake.drift));
    if (!fits(model, occupied, flake, flake.x, flake.y + 1))
        return false;
    flake.y++;
    return fits(model, occupied, flake, flake.x, flake.y + 1);
}
/** Updates flying shapes independently and reserves particles only when a shape breaks. */
function moveFlakes(model, occupied) {
    model.flakes.sort((left, right) => right.y - left.y);
    model.flakes = model.flakes.filter((flake) => {
        const intact = moveFlake(model, occupied, flake, flakeWind(model, flake, model.clockMs));
        if (!intact)
            releaseFlake(model, occupied, flake);
        return intact;
    });
}
/** The most columns a gust can carry a flake in one step. */
const maxGustColumns = 3;
/**
 * Returns the storm wind in columns per step. Slow fronts turn it left, right and back to
 * nearly straight down; quicker gusts ride on top of the front.
 */
function blizzardWind(clockMs) {
    const t = clockMs / 1000;
    const front = 0.75 * Math.sin(t / 4.7) + 0.35 * Math.sin(t / 2.3 + 1.7) + 0.4 * Math.sin(t / 11 + 0.4);
    const gust = 0.5 + 0.5 * Math.sin(1.3 * t + 2 * Math.sin(0.7 * t));
    return Math.max(-2.6, Math.min(2.6, front * (1.1 + 0.9 * gust)));
}
/** Returns the shared wind combined with this flake's own swaying motion. */
function flakeWind(model, flake, clockMs) {
    const period = 850 + 95 * flake.windPhase;
    const sway = Math.sin(clockMs / period + flake.windPhase);
    const storm = stormWind(model.options.storm);
    const breeze = 0.06 * Math.sin(clockMs / 1500) + 0.34 * sway;
    return breeze * (1 - storm) + storm * (blizzardWind(clockMs) + 0.25 * sway);
}
/** Returns the fractional display position, without crossing the next collision boundary. */
function flakePosition(model, flake) {
    const fraction = model.remainderMs / model.stepMs;
    const canFall = fits(model, model.occupancy, flake, flake.x, flake.y + 1);
    const wind = flakeWind(model, flake, model.clockMs + model.stepMs);
    const drift = Math.max(-maxGustColumns, Math.min(maxGustColumns, flake.drift + fraction * wind));
    const side = drift > 0 ? Math.ceil(drift) : Math.floor(drift);
    const canDrift = (stormWind(model.options.storm) > 0 || insideView(model, flake, flake.x + side))
        && fits(model, model.occupancy, flake, flake.x + side, flake.y)
        && (!canFall || fits(model, model.occupancy, flake, flake.x + side, flake.y + 1));
    return { x: flake.x + (canDrift ? drift : 0), y: flake.y + (canFall ? fraction : 0) };
}
/** Removes one base layer from each surface and passes vacancies up the snow columns. */
function trimPiles(model, occupied) {
    wakeAll(model);
    const vacancies = new Set();
    const floor = model.rows - 1;
    model.particles = model.particles.filter((particle) => {
        if (particle.kind !== 'settled')
            return true;
        if (particle.y !== floor && !model.terrain[cellIndex(model, particle.x, particle.y + 1)])
            return true;
        const index = cellIndex(model, particle.x, particle.y);
        occupied[index] = 0;
        vacancies.add(index);
        return false;
    });
    model.particles.sort((left, right) => right.y - left.y);
    for (const particle of model.particles) {
        if (particle.kind !== 'settled')
            continue;
        const index = cellIndex(model, particle.x, particle.y);
        const below = index + model.stride;
        if (vacancies.delete(below)) {
            occupied[index] = 0;
            occupied[below] = 2;
            vacancies.add(index);
            particle.y++;
        }
    }
}
/** Keeps the pile bounded by clearing excess settled cells from its lowest rows. */
function limitSettled(model, occupied) {
    const limit = settledLimit(model);
    // A floor heap that reaches maxFloorShare of the screen costs the whole pile its bottom
    // row: the pile sinks and keeps its shape instead of growing a flat top.
    const tallRow = model.rows - Math.max(entryRows, Math.floor(model.rows * maxFloorShare));
    let sink = 0;
    if (tallRow > 0) {
        // Only a column of snow standing on the floor counts, not a pile on an obstacle.
        for (let x = 0; x < model.columns && !sink; x++) {
            let y = tallRow;
            while (y < model.rows && occupied[cellIndex(model, x, y)] === 2) y++;
            if (y === model.rows && occupied[cellIndex(model, x, tallRow)] === 2) sink = 1;
        }
    }
    if (sink) {
        sink = 0;
        model.limitRow = model.rows - 1;
        for (let x = 0; x < model.columns; x++) {
            if (occupied[cellIndex(model, x, model.rows - 1)] === 2) sink++;
        }
    }
    if (!sink && cellTotal(model) <= limit) return;
    let settled = model.sleepers.size;
    const awakeSettled = new Map();
    for (const particle of model.particles) {
        if (particle.kind !== 'settled') continue;
        settled++;
        awakeSettled.set(cellIndex(model, particle.x, particle.y), particle);
    }
    let excess = Math.max(settled - limit, sink);
    if (excess <= 0) return;
    // Walk the grid from the lowest row with snow, without waking the piles. The column
    // cursor rotates so the floor thins evenly instead of from one side.
    if (model.clockMs >= model.limitAfterMs) {
        model.limitRow = model.rows - 1;
        model.limitAfterMs = model.clockMs + 100;
    }
    const removed = new Set();
    for (let y = model.limitRow ?? model.rows - 1; y >= 0 && excess > 0; y--) {
        model.limitRow = y;
        for (let i = 0; i < model.columns && excess > 0; i++) {
            const x = ((model.limitColumn ?? 0) + i) % model.columns;
            if (occupied[cellIndex(model, x, y)] !== 2) continue;
            // Take the top cell of the column standing on this one. The column ends up one
            // cell lower all the same, but without a hole that would climb up through the
            // pile one cell per step and flicker as dark specks.
            let top = y;
            while (top > -entryRows && occupied[cellIndex(model, x, top - 1)] === 2) top--;
            const index = cellIndex(model, x, top);
            if (model.sleepers.delete(index)) {
                markBaked(model, index);
            } else {
                const particle = awakeSettled.get(index);
                if (!particle) continue;
                removed.add(particle);
            }
            occupied[index] = 0;
            excess--;
            model.limitColumn = x + 1;
            // Anything resting on top of the column now has nothing under it, and the
            // neighbours may slide into the gap, so the slope settles as before.
            for (const [nx, ny] of [[x, top - 1], [x - 1, top - 1], [x + 1, top - 1], [x - 1, top], [x + 1, top]]) {
                const neighbour = wakeAt(model, nx, ny);
                if (neighbour) model.particles.push(neighbour);
            }
        }
    }
    if (removed.size) model.particles = model.particles.filter(particle => !removed.has(particle));
}

/** Attempts to spawn one complete mask in the top entry strip. */
function spawn(model, occupied) {
    const { random, columns, rows } = model;
    const storm = stormWind(model.options.storm);
    // A blizzard brings flakes in much more often and keeps more of them in the air.
    const rate = model.options.density * (1 + 3.5 * storm);
    const maxFlakes = Math.min(96, Math.round(model.options.maxFlakes * (1 + storm)));
    // Pace the snowfall so the sky never fills up to maxFlakes: a full sky would hold new
    // flakes back until a whole batch lands, and the snow would come down in bands.
    const steady = rows * model.stepMs / maxFlakes;
    model.spawnAfterMs = model.clockMs + Math.max(model.stepMs, (80 + random() * 60) / rate, steady * (0.8 + random() * 0.4));
    if (model.flakes.length >= maxFlakes || columns < flakeWidth || rows < 1)
        return;
    const mask = SNOW_SHAPES[Math.floor(random() * SNOW_SHAPES.length)];
    // Snow keeps falling at an even pace when the piles are full: limitSettled clears their
    // oldest bottom layers to make room.
    // In a storm, the stronger the wind, the more flakes arrive from the upwind side.
    const wind = storm * blizzardWind(model.clockMs);
    const fromSide = wind !== 0 && random() < Math.min(0.85, Math.abs(wind) / 1.4);
    const open = storm > 0;
    const span = open ? columns + 2 * sideMargin - flakeWidth : columns - flakeWidth;
    const flake = {
        mask,
        x: fromSide ? (wind > 0 ? -flakeWidth : columns)
            : Math.floor(random() * (span + 1)) - (open ? sideMargin : 0),
        y: fromSide ? Math.floor(random() * Math.max(1, rows * 0.85)) - entryRows : -entryRows,
        drift: 0,
        windPhase: random() * Math.PI * 2,
        shade: random(),
    };
    if (fits(model, occupied, flake, flake.x, flake.y))
        model.flakes.push(flake);
}
/** Updates occupancy for one tick, including any scheduled trim or spawn. */
function tick(model) {
    model.clockMs += model.stepMs;
    // Every move, landing, trim and scroll shift updates the occupancy grid as it happens,
    // so the grid does not need rebuilding from all cells on each step.
    const { occupancy: occupied } = model;
    moveParticles(model, occupied);
    moveFlakes(model, occupied);
    if (model.trimAfterMs !== undefined && model.clockMs >= model.trimAfterMs) {
        trimPiles(model, occupied);
        model.trimAfterMs += model.options.meltInterval;
    }
    limitSettled(model, occupied);
    if (model.options.density > 0 && model.clockMs >= model.spawnAfterMs)
        spawn(model, occupied);
}
/** Integrates elapsed time as whole steps, so a delayed frame cannot tunnel through an obstacle. */
function advanceSnow(model, elapsedMs) {
    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0)
        return;
    model.remainderMs += elapsedMs;
    while (model.remainderMs >= model.stepMs) {
        model.remainderMs -= model.stepMs;
        tick(model);
    }
}
/** Portfolio adaptation: rasterize real silhouettes, rather than transparent border boxes. */
function setTerrain(scene, rectangles) {
    wakeAll(scene);
    scene.terrain.fill(0);
    scene.underside.fill(0);
    scene.slope.fill(0);
    const folderTop = new Int32Array(scene.columns).fill(scene.rows);
    for (const { left, right, top, bottom, slippery } of rectangles) {
        for (let y = top; y < bottom; y++) {
            scene.terrain.fill(1, cellIndex(scene, left, y), cellIndex(scene, right, y));
        }
        if (slippery) {
            for (let x = left; x < right; x++) folderTop[x] = Math.min(folderTop[x], top);
        }
    }
    // Mark only exposed undersides; the internal joins of a multi-piece silhouette are solid.
    for (const { left, right, bottom } of rectangles) {
        if (bottom >= scene.rows) continue;
        for (let x = left; x < right; x++) {
            const index = cellIndex(scene, x, bottom);
            if (!scene.terrain[index]) scene.underside[index] = 1;
        }
    }
    // Locate downhill directions on the exposed upper profile of the tab. Looking three
    // cells ahead bridges stair steps produced by rasterizing its curved edge.
    for (let x = 0; x < scene.columns; x++) {
        const top = folderTop[x];
        if (top <= -entryRows || top >= scene.rows) continue;
        const index = cellIndex(scene, x, top - 1);
        if (scene.terrain[index]) continue;
        let side = 0, drop = 0;
        for (const direction of [-1, 1]) {
            for (let step = 1; step <= 3; step++) {
                const nx = x + direction * step;
                if (nx < 0 || nx >= scene.columns || folderTop[nx] < top) break;
                const delta = folderTop[nx] - top;
                // The outermost edge also releases snow, but never a hidden part of the folder.
                if (delta > 0 && delta / step > drop) {
                    side = direction;
                    drop = delta / step;
                    break;
                }
            }
        }
        if (side && x + side >= 0 && x + side < scene.columns &&
            !scene.terrain[cellIndex(scene, x + side, top - 1)]) scene.slope[index] = side;
    }
}

/** Sample the actual macOS folder clip-path used in portfolio-design30.css. */
function folderBackOutline(w, h) {
    const points = [];
    let x = 0, y = 10;
    const add = (a, b) => { points.push([a * w / 100, b * h / 100]); x = a; y = b; };
    const curve = (a, b, c, d, e, f) => {
        const sx = x, sy = y;
        for (let i = 1; i <= 8; i++) {
            const t = i / 8, k = 1 - t;
            add(k*k*k*sx + 3*k*k*t*a + 3*k*t*t*c + t*t*t*e,
                k*k*k*sy + 3*k*k*t*b + 3*k*t*t*d + t*t*t*f);
        }
    };
    add(0, 10);
    curve(0,4,3,0,7,0); add(29,0);
    curve(32,0,33,2,35,5); curve(37,9,38,11,40,11); add(93,11);
    curve(97,11,100,15,100,21); add(100,90);
    curve(100,96,97,100,93,100); add(7,100);
    curve(3,100,0,96,0,90);
    return points;
}

function radiusPair(value, w, h) {
    const [a, b = a] = value.split(/\s+/);
    const resolve = (part, axis) => Math.max(0, part.endsWith('%') ? parseFloat(part) * axis / 100 : parseFloat(part) || 0);
    return [Math.min(w / 2, resolve(a, w)), Math.min(h / 2, resolve(b, h))];
}

/** Trace visible rounded corners, including the actual logo artwork instead of the enclosing button. */
function roundedOutline(w, h, style) {
    const corners = [
        [style.borderTopLeftRadius, 0, 0, Math.PI],
        [style.borderTopRightRadius, w, 0, Math.PI * 1.5],
        [style.borderBottomRightRadius, w, h, 0],
        [style.borderBottomLeftRadius, 0, h, Math.PI * .5],
    ];
    const result = [];
    for (const [radius, x, y, angle] of corners) {
        const [rx, ry] = radiusPair(radius, w, h);
        const cx = x === 0 ? rx : x - rx;
        const cy = y === 0 ? ry : y - ry;
        for (let i = 0; i <= 8; i++) {
            const a = angle + i * Math.PI / 16;
            result.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
        }
    }
    return result;
}

/** Project the outline into the current viewport, following zoom, drag and hover tilt. */
function projectOutline(element, box, points, w, h) {
    let matrix = new DOMMatrix();
    for (let node = element; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        let transform = style.transform === 'none' ? new DOMMatrix() : new DOMMatrix(style.transform);
        const rotation = style.rotate;
        if (rotation && rotation !== 'none' && /^-?[\d.]+deg$/.test(rotation)) {
            transform = new DOMMatrix().rotate(parseFloat(rotation)).multiply(transform);
        }
        matrix = transform.multiply(matrix);
        if (node.classList.contains('home-canvas')) break;
    }
    const project = ([x, y]) => {
        const p = matrix.transformPoint(new DOMPoint(x - w/2, y - h/2, 0, 1));
        return [p.x / (p.w || 1), p.y / (p.w || 1)];
    };
    const bounds = [[0,0],[w,0],[w,h],[0,h]].map(project);
    const minX = Math.min(...bounds.map(p => p[0])), maxX = Math.max(...bounds.map(p => p[0]));
    const minY = Math.min(...bounds.map(p => p[1])), maxY = Math.max(...bounds.map(p => p[1]));
    return points.map(point => {
        const [x,y] = project(point);
        return [box.left + (x-minX) * box.width / Math.max(0.001,maxX-minX),
            box.top + (y-minY) * box.height / Math.max(0.001,maxY-minY)];
    });
}

/** Rasterize the silhouette as column spans, sampling pixel centers instead of padding. */
function measureObstacles(selector, scene, size, offsetX, offset) {
    const rectangles = [];
    for (const element of document.querySelectorAll(selector)) {
        const style = getComputedStyle(element);
        if (!element.getClientRects().length || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
        const box = element.getBoundingClientRect();
        const w = element.offsetWidth, h = element.offsetHeight;
        if (!w || !h || box.right <= offsetX || box.left >= offsetX + scene.columns * size ||
            box.bottom <= offset - entryRows * size || box.top >= offset + scene.rows * size) continue;
        const slippery = element.classList.contains('folder-back');
        const outline = slippery ? folderBackOutline(w, h) : roundedOutline(w, h, style);
        const polygon = projectOutline(element, box, outline, w, h);
        const left = Math.max(0, Math.floor((box.left - offsetX) / size));
        const right = Math.min(scene.columns, Math.ceil((box.right - offsetX) / size));
        let last;
        for (let column = left; column < right; column++) {
            const x = offsetX + (column + .5) * size;
            const intersections = [];
            for (let i = 0; i < polygon.length; i++) {
                const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
                if ((ax <= x && bx > x) || (bx <= x && ax > x)) {
                    intersections.push(ay + (by - ay) * (x - ax) / (bx - ax));
                }
            }
            if (intersections.length < 2) { last = undefined; continue; }
            const top = Math.max(-entryRows, Math.ceil((Math.min(...intersections) - offset) / size - .5));
            const bottom = Math.min(scene.rows, Math.ceil((Math.max(...intersections) - offset) / size - .5));
            if (top >= bottom) { last = undefined; continue; }
            if (last && last.right === column && last.top === top && last.bottom === bottom) last.right++;
            else {
                last = { left: column, right: column + 1, top, bottom, slippery };
                rectangles.push(last);
            }
        }
    }
    return rectangles;
}

/** Finds the contiguous settled columns rooted at the viewport floor before it lifts. */
function floorSupportedCells(scene) {
    // Read the grid directly: settled cells are exactly the ones marked 2.
    const floor = new Set();
    for (let x = 0; x < scene.columns; x++) {
        for (let y = scene.rows - 1; y >= 0; y--) {
            const index = cellIndex(scene, x, y);
            if (scene.occupancy[index] !== 2) break;
            floor.add(index);
        }
    }
    return floor;
}

/**
 * Changes only the scene height and keeps the snow. Mobile browsers resize the viewport
 * while scrolling as their toolbars hide and show; a fresh scene would wipe every pile.
 * The floor pile moves with the floor, everything else keeps its place from the top.
 */
function resizeSnow(scene, rows) {
    wakeAll(scene);
    const next = createSnow(scene.columns, rows, scene.options);
    for (const key of ['clockMs', 'remainderMs', 'spawnAfterMs', 'trimAfterMs', 'limitAfterMs', 'stepMs'])
        next[key] = scene[key];
    const shift = rows - scene.rows;
    const floor = floorSupportedCells(scene);
    const place = (particle) => {
        if (particle.y < -entryRows || particle.y >= rows) return;
        const index = cellIndex(next, particle.x, particle.y);
        if (next.occupancy[index] !== 0) return;
        next.occupancy[index] = particle.kind === 'settled' ? 2 : 1;
        next.particles.push(particle);
    };
    const rest = [];
    for (const particle of scene.particles) {
        if (floor.has(cellIndex(scene, particle.x, particle.y))) {
            particle.y += shift;
            place(particle);
        } else {
            rest.push(particle);
        }
    }
    for (const particle of rest) place(particle);
    next.flakes = scene.flakes.filter((flake) => flake.y + entryRows <= rows);
    return next;
}

/** Lifts small pieces by different amounts during scrolling and reserves each new position. */
function shiftSnow(scene, dx, dy) {
    wakeAll(scene);
    // The floor pile belongs to the viewport floor, not the page: scrolling either way
    // tosses it up instead of carrying it off the bottom edge.
    const lifted = dy !== 0 ? floorSupportedCells(scene) : null;
    const pieces = [];
    const attached = [];
    const vacated = [];
    for (const particle of scene.particles) {
        vacated.push(cellIndex(scene, particle.x, particle.y));
        if (particle.tumbleUntil === undefined && lifted?.has(cellIndex(scene, particle.x, particle.y))) {
            const group = Math.floor(particle.x / 5) * 31 + Math.floor(particle.y / 2) * 17;
            particle.liftShare = (group % 5) * 0.225;
            particle.liftRemainder = 0;
            particle.liftUntil = scene.clockMs + 280;
            particle.tumbleUntil = particle.liftUntil;
            particle.scrollCovered = scene.occupancy[cellIndex(scene, particle.x, particle.y - 1)] !== 0;
        }
        particle.x -= dx;
        if (particle.tumbleUntil === undefined) {
            particle.y -= dy;
            attached.push(particle);
        } else {
            pieces.push(particle);
        }
    }
    // Clear only the cells snow occupied: the grid is millions of cells at small cell sizes.
    const occupied = scene.occupancy;
    for (const index of vacated) occupied[index] = 0;
    scene.particles = [];
    for (const particle of pieces.concat(attached)) {
        const { x } = particle;
        if (blockedByTerrain(scene, x, particle.y)) continue;
        while (!blockedByTerrain(scene, x, particle.y) && occupied[cellIndex(scene, x, particle.y)]) {
            particle.y--;
        }
        if (blockedByTerrain(scene, x, particle.y)) continue;
        occupied[cellIndex(scene, x, particle.y)] = particle.kind === 'settled' ? 2 : 1;
        scene.particles.push(particle);
    }

    // Let upper fragments move first so lower pieces can use the space beneath them.
    if (dy !== 0) {
        const push = Math.abs(dy);
        pieces.sort((left, right) => left.y - right.y);
        for (const particle of pieces) {
            // Share the scroll impulse across frames while the fragment is still taking off.
            if (scene.clockMs >= particle.liftUntil || blockedByTerrain(scene, particle.x, particle.y)) continue;
            const { x, y } = particle;
            const lift = particle.liftRemainder + Math.min(push, Math.ceil(48 / scene.options.cellSize)) * particle.liftShare;
            const target = Math.floor(lift);
            particle.liftRemainder = lift - target;
            if (!target || blocked(scene, occupied, x, y - 1)) continue;
            occupied[cellIndex(scene, x, y)] = 0;
            for (let moved = 0; moved < target && !blocked(scene, occupied, x, particle.y - 1); moved++) {
                particle.y--;
            }
            particle.kind = 'loose';
            particle.tumbleUntil = scene.clockMs + 650;
            if (particle.tumblePace === undefined) {
                const variation = Math.abs(x * 17 + y * 31) % 19;
                particle.tumblePace = 1 + variation % 4;
                particle.tumbleSide = (Math.floor(x / 4) + variation) % 3 - 1;
            }
            particle.tumbleAt = scene.clockMs + 45 + Math.round(35 * particle.liftShare);
            particle.swayAt = particle.tumbleAt;
            occupied[cellIndex(scene, x, particle.y)] = 1;
        }
    }

    // The piles only moved: put their buried cells back to sleep now, rather than stepping
    // every cell again on each scrolled frame.
    let awake = 0;
    for (const particle of scene.particles) {
        if (isAtRest(scene, occupied, particle))
            scene.sleepers.set(cellIndex(scene, particle.x, particle.y), particle);
        else
            scene.particles[awake++] = particle;
    }
    scene.particles.length = awake;

    for (const flake of scene.flakes) {
        flake.x -= dx;
        flake.y -= dy;
    }
    scene.flakes = scene.flakes.filter(({ x, y }) =>
        x >= -sideMargin && x + flakeWidth <= scene.columns + sideMargin && y >= -entryRows && y < scene.rows);
}

/** Opaque RGBA words for the four pile shades, in the platform's byte order. */
const pileColors = (() => {
    const words = new Uint32Array(4);
    const bytes = new Uint8Array(words.buffer);
    ['#9aafbe', '#b0c5d0', '#cee2eb', '#f0f8f7'].forEach((hex, i) => {
        bytes.set([1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).concat(255), i * 4);
    });
    return words;
})();
/** Picks a pile shade: darker when snow lies on top of the cell. */
function pileColor(scene, particle, covered) {
    return pileColors[(covered ? 0 : 2) + (particle.shade < 0.45 ? 0 : 1)];
}
/**
 * Renders settled and loose snow, once per grid cell, using the cell above for shading.
 * Sleeping cells live in a baked layer that only changes where cells fell asleep, woke up
 * or got covered; awake cells are drawn over it each time. Only the changed area is uploaded.
 */
function drawPile(ctx, scene) {
    const { columns, rows } = scene;
    if (scene.image?.width !== columns || scene.image.height !== rows) {
        scene.image = ctx.createImageData(columns, rows);
        scene.pixels = new Uint32Array(scene.image.data.buffer);
        scene.baked = new Uint32Array(columns * rows);
        scene.drawn = [];
        scene.rebake = true;
    }
    const { pixels, baked } = scene;
    let left = columns, top = rows, right = -1, bottom = -1;
    const touch = (x, y) => {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
    };
    const bake = (x, y) => {
        const index = cellIndex(scene, x, y);
        const sleeper = scene.sleepers.get(index);
        const color = sleeper ? pileColor(scene, sleeper, scene.occupancy[index - scene.stride] !== 0) : 0;
        baked[y * columns + x] = color;
        pixels[y * columns + x] = color;
        touch(x, y);
    };
    if (scene.rebake) {
        baked.fill(0);
        pixels.fill(0);
        for (const [index, sleeper] of scene.sleepers) {
            if (sleeper.y >= 0) bake(sleeper.x, sleeper.y);
        }
        scene.drawn.length = 0;
        scene.bakeChanges.length = 0;
        scene.rebake = false;
        left = 0; top = 0; right = columns - 1; bottom = rows - 1;
    } else {
        for (const index of scene.bakeChanges) {
            const y = Math.floor(index / scene.stride) - entryRows;
            const x = index % scene.stride - sideMargin;
            if (y >= 0 && y < rows && x >= 0 && x < columns) bake(x, y);
        }
        scene.bakeChanges.length = 0;
    }
    // Restore what the awake cells covered last time, then draw them where they are now.
    for (const at of scene.drawn) {
        pixels[at] = baked[at];
        touch(at % columns, Math.floor(at / columns));
    }
    scene.drawn.length = 0;
    for (const particle of scene.particles) {
        const { x, y, scrollCovered } = particle;
        if (y < 0 || x < 0 || x >= columns || y >= rows) continue;
        // Any snow above shades the cell, falling or settled. Otherwise a column dropping by a
        // row after melting would flash in light stripes for a frame.
        const covered = scrollCovered ?? (scene.occupancy[cellIndex(scene, x, y - 1)] !== 0);
        const at = y * columns + x;
        pixels[at] = pileColor(scene, particle, covered);
        scene.drawn.push(at);
        touch(x, y);
    }
    if (right >= left) ctx.putImageData(scene.image, 0, 0, left, top, right - left + 1, bottom - top + 1);
}

/** Bakes one tiny image per original snowflake pattern. */
function buildSprites() {
    const canvas = document.createElement('canvas');
    canvas.width = flakeWidth;
    canvas.height = entryRows;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Pixel snow requires Canvas 2D.');
    return new Map(SNOW_SHAPES.map(mask => {
        context.clearRect(0, 0, flakeWidth, entryRows);
        context.fillStyle = '#e5f1ee';
        for (const { x, y } of mask) context.fillRect(x, y, 1, 1);
        return [mask, canvas.toDataURL()];
    }));
}

/** Accepts supported options and clamps numerical values to practical limits. */
function normalizeOptions(input) {
    const clamp = (value, fallback, min, max) =>
        Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    if (input.scroll !== undefined && input.scroll !== 'fixed' && input.scroll !== 'page') {
        throw new TypeError('scroll must be "fixed" or "page".');
    }
    if (input.mobile !== undefined && input.mobile !== 'simple' && input.mobile !== 'full') {
        throw new TypeError('mobile must be "simple" or "full".');
    }
    return {
        selector: input.selector ?? '[data-snow-obstacle]',
        cellSize: Math.round(clamp(input.cellSize, 2, 1, 12)),
        density: clamp(input.density, 1, 0, 4),
        storm: clamp(input.storm, 0.3, 0, 1),
        meltInterval: input.meltInterval === 0 ? 0 : clamp(input.meltInterval, 4000, 500, 60_000),
        maxSettled: Math.round(clamp(input.maxSettled, 8000, 0, 24_000)),
        maxFlakes: Math.round(clamp(input.maxFlakes, 48, 1, 96)),
        zIndex: Math.round(clamp(input.zIndex, 1000, -2147483648, 2147483647)),
        scroll: input.scroll ?? 'fixed',
        mobile: input.mobile ?? 'simple',
        random: typeof input.random === 'function' ? input.random : Math.random,
    };
}

/**
 * Mounts decorative pixel snow on the current document. Mark solid elements with data-snow-obstacle.
 * Call after the body exists. Returns a controller with pause, resume, and destroy methods.
 *
 * @param {object} [input] Options described in the accompanying README.
 */
export function mountPixelSnow(input = {}) {
    if (!document.body) throw new Error('Mount pixel snow after document.body exists.');
    const options = normalizeOptions(input);
    document.querySelector(options.selector);
    // Touch screens scroll off the main thread and resize their toolbars while scrolling, so by
    // default they get the calm version: snow stays on the screen and only piles on its floor.
    const simple = options.mobile === 'simple' && matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (simple) options.scroll = 'fixed';
    const size = options.cellSize;
    const host = document.createElement('div');
    host.dataset.pixelSnow = '';
    host.setAttribute('aria-hidden', 'true');
    Object.assign(host.style, {
        position: 'fixed', top: '0', left: '0', right: '0', height: '100vh', overflow: 'hidden',
        pointerEvents: 'none', zIndex: String(options.zIndex),
    });
    // Mobile browsers grow and shrink their toolbars while the page scrolls. Sized to the
    // largest viewport the layer keeps one height through that, so the floor does not jump;
    // with the toolbars shown, the floor sits under them at the bottom of the screen.
    host.style.height = '100lvh';
    // With 'page' the layer lives in the document and scrolls with it natively. A fixed layer
    // would be moved by script a frame after the browser scrolled the page, and on phones,
    // where scrolling runs off the main thread, the snow would shake against the content.
    // The frame clips the layer to the document so it never adds scrollable space.
    let frameBox = null;
    if (options.scroll === 'page') {
        frameBox = document.createElement('div');
        frameBox.dataset.pixelSnow = '';
        frameBox.setAttribute('aria-hidden', 'true');
        Object.assign(frameBox.style, {
            position: 'absolute', top: '0', left: '0', width: '100%', height: '100%', overflow: 'hidden',
            pointerEvents: 'none', zIndex: String(options.zIndex),
        });
        frameBox.style.overflow = 'clip';
        host.removeAttribute('data-pixel-snow');
        host.style.position = 'absolute';
        host.style.zIndex = '';
        frameBox.append(host);
    }
    const outer = frameBox ?? host;
    const root = host.attachShadow({ mode: 'open' });
    const flight = document.createElement('div');
    const canvas = document.createElement('canvas');
    for (const layer of [flight, canvas]) {
        Object.assign(layer.style, {
            position: 'absolute', left: '0', bottom: '0', pointerEvents: 'none', imageRendering: 'pixelated',
        });
    }
    flight.style.right = '0';
    root.append(flight, canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Pixel snow requires Canvas 2D.');
    const sprites = buildSprites();
    const images = new Map();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let scene;
    let terrainKey = '';
    let scrollY = window.scrollY;
    let frameTop = 0;
    let raf = 0;
    let last = 0;
    let nextMeasure = 0;
    let nextPaint = 0;
    let dirty = true;
    let paused = false;
    let destroyed = false;

    /** Keeps whole flakes on a separate, subpixel layer. */
    function drawFlight() {
        const active = new Set(scene.flakes);
        let impact = false;
        for (const [flake, image] of images) {
            if (active.has(flake)) continue;
            image.remove();
            images.delete(flake);
            impact = true;
        }
        for (const flake of scene.flakes) {
            let image = images.get(flake);
            if (!image) {
                image = new Image(flakeWidth * size, entryRows * size);
                image.alt = '';
                image.src = sprites.get(flake.mask);
                Object.assign(image.style, {
                    position: 'absolute', top: '0', left: '0', imageRendering: 'pixelated', pointerEvents: 'none',
                });
                images.set(flake, image);
                flight.append(image);
            }
            const { x, y } = flakePosition(scene, flake);
            image.style.transform = `translate(${x * size}px, ${y * size}px)`;
        }
        return impact;
    }

    /** Measures tagged elements on scroll and periodically to follow ordinary layout changes. */
    function sync(now) {
        dirty = false;
        nextMeasure = now + 140;
        let dy = 0;
        if (frameBox) {
            // Keep the frame as tall as the document, then follow the scroll in whole cells.
            const page = document.documentElement.getBoundingClientRect();
            frameTop = frameBox.getBoundingClientRect().top + window.scrollY;
            const bottom = Math.max(page.bottom + window.scrollY, window.innerHeight);
            frameBox.style.height = `${Math.max(0, Math.round(bottom - frameTop))}px`;
            if (scene) dy = Math.trunc((window.scrollY - scrollY) / size);
            scrollY += dy * size;
            host.style.top = `${scrollY - frameTop}px`;
        }
        const bounds = host.getBoundingClientRect();
        const columns = Math.max(1, Math.floor(bounds.width / size));
        const rows = Math.max(1, Math.floor(bounds.height / size));
        if (scene && scene.columns === columns && scene.rows !== rows) {
            // Height only: a mobile toolbar hid or showed. Keep the snow.
            scene = resizeSnow(scene, rows);
            terrainKey = '';
            canvas.height = rows;
            canvas.style.height = flight.style.height = `${rows * size}px`;
        } else if (!scene || scene.columns !== columns || scene.rows !== rows) {
            scene = createSnow(columns, rows, options);
            terrainKey = '';
            canvas.width = columns;
            canvas.height = rows;
            canvas.style.width = `${columns * size}px`;
            canvas.style.height = flight.style.height = `${rows * size}px`;
            flight.replaceChildren();
            images.clear();
        }
        const rectangles = simple ? [] : measureObstacles(options.selector, scene, size, bounds.left, bounds.top + bounds.height - rows * size);
        const key = JSON.stringify(rectangles);
        const changed = key !== terrainKey;
        if (changed) {
            setTerrain(scene, rectangles);
            terrainKey = key;
        }
        if (changed || dy) {
            shiftSnow(scene, 0, dy);
            nextPaint = 0;
        }
    }

    /** Advances simulation and paints compact piles at up to 30 FPS plus impact frames. */
    function frame(now) {
        if (dirty || now >= nextMeasure) sync(now);
        advanceSnow(scene, last ? Math.min(120, now - last) : 0);
        last = now;
        const impact = drawFlight();
        if (impact || now >= nextPaint) {
            drawPile(ctx, scene);
            nextPaint = now + 32;
        }
        raf = requestAnimationFrame(frame);
    }

    /** Invalidates geometry without reading layout in the scroll event. */
    function invalidate() { dirty = true; }

    /** Stops work while hidden, paused, or under the reduced-motion preference. */
    function updatePlayback() {
        cancelAnimationFrame(raf);
        last = 0;
        dirty = true;
        host.style.visibility = reduced.matches ? 'hidden' : 'visible';
        if (!destroyed && !paused && !document.hidden && !reduced.matches) {
            raf = requestAnimationFrame(frame);
        }
    }

    document.body.append(outer);
    window.addEventListener('resize', invalidate);
    window.addEventListener('scroll', invalidate, { capture: true, passive: true });
    document.addEventListener('visibilitychange', updatePlayback);
    reduced.addEventListener('change', updatePlayback);
    updatePlayback();

    return {
        /** Updates storm, density, melting and pile limit without remounting. */
        configure(settings) {
            if (destroyed) return;
            const next = normalizeOptions({
                ...options,
                density: settings.density ?? options.density,
                storm: settings.storm ?? options.storm,
                meltInterval: settings.meltInterval ?? options.meltInterval,
                maxSettled: settings.maxSettled ?? options.maxSettled,
            });
            if (scene && next.storm !== options.storm) {
                const newStep = stepFor(next);
                scene.remainderMs *= newStep / scene.stepMs;
                scene.stepMs = newStep;
            }
            if (scene && (next.density !== options.density || next.storm !== options.storm)) {
                scene.spawnAfterMs = scene.clockMs;
            }
            if (scene && next.meltInterval !== options.meltInterval) scene.trimAfterMs = undefined;
            options.density = next.density;
            options.storm = next.storm;
            options.meltInterval = next.meltInterval;
            options.maxSettled = next.maxSettled;
        },
        /** Freezes the scene at its current position. */
        pause() { paused = true; updatePlayback(); },
        /** Resumes and re-measures page geometry. */
        resume() { if (!destroyed) { paused = false; updatePlayback(); } },
        /** Removes the overlay and releases all listeners. */
        destroy() {
            if (destroyed) return;
            destroyed = true;
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', invalidate);
            window.removeEventListener('scroll', invalidate, true);
            document.removeEventListener('visibilitychange', updatePlayback);
            reduced.removeEventListener('change', updatePlayback);
            images.clear();
            outer.remove();
        },
    };
}
