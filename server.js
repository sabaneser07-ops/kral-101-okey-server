const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: "*" }
});

const rooms = new Map();

app.get("/", (req, res) => {
  res.json({
    name: "KRAL 101 OKEY",
    status: "online",
    rooms: rooms.size,
    version: "2.0"
  });
});

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function createDeck() {
  const colors = ["red", "blue", "black", "yellow"];
  const deck = [];
  let id = 0;

  for (let set = 0; set < 2; set++) {
    for (const color of colors) {
      for (let value = 1; value <= 13; value++) {
        deck.push({
          id: String(id++),
          color,
          value,
          falseJoker: false
        });
      }
    }
  }

  deck.push({
    id: String(id++),
    color: "joker",
    value: 0,
    falseJoker: true
  });

  deck.push({
    id: String(id++),
    color: "joker",
    value: 0,
    falseJoker: true
  });

  return shuffle(deck);
}

function roomPlayers(room) {
  return room.players.map(p => ({
    id: p.id,
    name: p.name,
    ready: p.ready
  }));
}

function publicState(room) {
  const game = room.game;

  return {
    code: room.code,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      handCount: game ? game.hands[p.id].length : 0
    })),
    started: Boolean(game),
    currentTurn: game ? game.currentTurn : null,
    phase: game ? game.phase : null,
    indicator: game ? game.indicator : null,
    okey: game ? game.okey : null,
    discardTop: game ? game.discard.at(-1) || null : null,
    discardCount: game ? game.discard.length : 0,
    wallCount: game ? game.wall.length : 0,
    melds: game ? game.melds : [],
    finished: game ? game.finished : false
  };
}

function sendState(room) {
  io.to(room.code).emit("gameState", publicState(room));

  if (!room.game) return;

  for (const player of room.players) {
    io.to(player.id).emit("yourHand", {
      hand: room.game.hands[player.id] || []
    });
  }
}

function currentPlayer(room, socket) {
  const game = room.game;

  if (!game || game.finished) return null;

  const player = room.players[game.currentTurn];

  if (!player || player.id !== socket.id) return null;

  return player;
}

function validMeld(tiles) {
  if (tiles.length !== 3 && tiles.length !== 4) {
    return false;
  }

  if (tiles.some(t => t.falseJoker)) {
    return false;
  }

  const sameNumber = tiles.every(
    t => t.value === tiles[0].value
  );

  const differentColors =
    new Set(tiles.map(t => t.color)).size === tiles.length;

  if (sameNumber && differentColors) {
    return true;
  }

  const sameColor = tiles.every(
    t => t.color === tiles[0].color
  );

  const values = tiles.map(t => t.value).sort((a, b) => a - b);

  const sequence = values.every(
    (value, index) =>
      index === 0 || value === values[index - 1] + 1
  );

  return sameColor && sequence;
}

function meldPoints(tiles) {
  return tiles.reduce((sum, tile) => sum + tile.value, 0);
}

function startGame(room) {
  if (room.players.length !== 4) return false;
  if (room.game) return false;

  const deck = createDeck();

  const indicatorIndex = deck.findIndex(
    tile => !tile.falseJoker
  );

  const indicator = deck.splice(indicatorIndex, 1)[0];

  const jokerValue = indicator.value === 13
    ? 1
    : indicator.value + 1;

  const okey = {
    color: indicator.color,
    value: jokerValue
  };

  const hands = {};

  for (let i = 0; i < 4; i++) {
    const player = room.players[i];
    const count = i === 0 ? 22 : 21;

    hands[player.id] = deck.splice(0, count);
  }

  room.game = {
    hands,
    wall: deck,
    discard: [],
    indicator,
    okey,
    currentTurn: 0,
    phase: "discard",
    opened: [],
    melds: [],
    finished: false
  };

  return true;
}

function nextTurn(room) {
  room.game.currentTurn =
    (room.game.currentTurn + 1) % 4;

  room.game.phase = "draw";
}

function removeTiles(hand, ids) {
  const selected = ids.map(id =>
    hand.find(tile => tile.id === String(id))
  );

  if (selected.some(tile => !tile)) return null;

  if (new Set(ids.map(String)).size !== ids.length) {
    return null;
  }

  return selected;
}

function removeFromHand(hand, ids) {
  const set = new Set(ids.map(String));

  return hand.filter(tile => !set.has(tile.id));
}

io.on("connection", socket => {
  console.log("Bağlandı:", socket.id);

  socket.on("createRoom", (data = {}, callback = () => {}) => {
    const name = String(data.name || "Oyuncu").slice(0, 20);

    let code;

    do {
      code = crypto.randomBytes(3)
        .toString("hex")
        .toUpperCase();
    } while (rooms.has(code));

    const room = {
      code,
      host: socket.id,
      players: [{
        id: socket.id,
        name,
        ready: false
      }],
      game: null
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    callback({
      success: true,
      code,
      players: roomPlayers(room)
    });

    sendState(room);
  });

  socket.on("joinRoom", (data = {}, callback = () => {}) => {
    const code = String(data.code || "").toUpperCase();
    const name = String(data.name || "Oyuncu").slice(0, 20);
    const room = rooms.get(code);

    if (!room) {
      return callback({
        success: false,
        error: "Oda bulunamadı."
      });
    }

    if (room.players.length >= 4 || room.game) {
      return callback({
        success: false,
        error: "Oda dolu veya oyun başlamış."
      });
    }

    if (socket.data.roomCode) {
      return callback({
        success: false,
        error: "Zaten bir odadasın."
      });
    }

    room.players.push({
      id: socket.id,
      name,
      ready: false
    });

    socket.join(code);
    socket.data.roomCode = code;

    callback({
      success: true,
      code,
      players: roomPlayers(room)
    });

    sendState(room);
  });

  socket.on("setReady", (ready) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.game) return;

    const player = room.players.find(
      p => p.id === socket.id
    );

    if (!player) return;

    player.ready = Boolean(ready);

    io.to(room.code).emit("roomUpdate", {
      players: roomPlayers(room)
    });
  });

  socket.on("startGame", (callback = () => {}) => {
    const room = rooms.get(socket.data.roomCode);

    if (!room || room.host !== socket.id) {
      return callback({
        success: false,
        error: "Sadece oda sahibi başlatabilir."
      });
    }

    if (room.players.length !== 4) {
      return callback({
        success: false,
        error: "Oyun için 4 oyuncu gerekli."
      });
    }

    if (!room.players.every(p => p.ready)) {
      return callback({
        success: false,
        error: "Önce bütün oyuncular hazır olmalı."
      });
    }

    if (!startGame(room)) {
      return callback({
        success: false,
        error: "Oyun başlatılamadı."
      });
    }

    callback({ success: true });
    sendState(room);
  });

  socket.on("drawTile", (source, callback = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room && currentPlayer(room, socket);

    if (!player) {
      return callback({
        success: false,
        error: "Sıra sende değil."
      });
    }

    const game = room.game;

    if (game.phase !== "draw") {
      return callback({
        success: false,
        error: "Önce elindeki taşı atmalısın."
      });
    }

    let tile;

    if (source === "discard") {
      if (game.discard.length === 0) {
        return callback({
          success: false,
          error: "Atılan taş yok."
        });
      }

      tile = game.discard.pop();
    } else {
      if (game.wall.length === 0) {
        return callback({
          success: false,
          error: "Ortadaki taşlar bitti."
        });
      }

      tile = game.wall.pop();
    }

    game.hands[player.id].push(tile);
    game.phase = "discard";

    callback({ success: true });
    sendState(room);
  });

  socket.on("open101", (groups, callback = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room && currentPlayer(room, socket);

    if (!player) {
      return callback({
        success: false,
        error: "Sıra sende değil."
      });
    }

    const game = room.game;

    if (game.phase !== "discard") {
      return callback({
        success: false,
        error: "Önce taş çekmelisin."
      });
    }

    if (game.opened.includes(player.id)) {
      return callback({
        success: false,
        error: "Zaten açmışsın."
      });
    }

    if (!Array.isArray(groups) || groups.length === 0) {
      return callback({
        success: false,
        error: "Geçerli perler gönder."
      });
    }

    const hand = game.hands[player.id];
    const allIds = groups.flat();

    const selected = removeTiles(hand, allIds);

    if (!selected || groups.some(g => !Array.isArray(g))) {
      return callback({
        success: false,
        error: "Taş seçimi geçersiz."
      });
    }

    let total = 0;
    const newMelds = [];

    for (const ids of groups) {
      const tiles = removeTiles(hand, ids);

      if (!tiles || !validMeld(tiles)) {
        return callback({
          success: false,
          error: "Geçersiz seri veya grup."
        });
      }

      total += meldPoints(tiles);

      newMelds.push({
        player: player.name,
        tiles
      });
    }

    if (total < 101) {
      return callback({
        success: false,
        error: "Açmak için en az 101 puan gerekli."
      });
    }

    game.hands[player.id] = removeFromHand(hand, allIds);
    game.opened.push(player.id);
    game.melds.push(...newMelds);

    callback({
      success: true,
      points: total
    });

    sendState(room);
  });

  socket.on("discardTile", (tileId, callback = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room && currentPlayer(room, socket);

    if (!player) {
      return callback({
        success: false,
        error: "Sıra sende değil."
      });
    }

    const game = room.game;

    if (game.phase !== "discard") {
      return callback({
        success: false,
        error: "Önce taş çekmelisin."
      });
    }

    const hand = game.hands[player.id];

    if (hand.length === 0) {
      return callback({
        success: false,
        error: "Atılacak taş yok."
      });
    }

    const index = hand.findIndex(
      tile => tile.id === String(tileId)
    );

    if (index === -1) {
      return callback({
        success: false,
        error: "Bu taş elinde yok."
      });
    }

    const [tile] = hand.splice(index, 1);
    game.discard.push(tile);

    if (hand.length === 0) {
      game.finished = true;

      io.to(room.code).emit("gameOver", {
        winner: player.name
      });
    } else {
      nextTurn(room);
    }

    callback({ success: true });
    sendState(room);
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);

    if (!room) return;

    room.players = room.players.filter(
      p => p.id !== socket.id
    );

    if (room.players.length === 0) {
      rooms.delete(code);
    } else {
      if (room.host === socket.id) {
        room.host = room.players[0].id;
      }

      io.to(code).emit("roomUpdate", {
        players: roomPlayers(room)
      });

      sendState(room);
    }
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("KRAL 101 OKEY v2.0 çalışıyor:", PORT);
});
