const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();

app.get("/", (req, res) => {
  res.json({
    name: "KRAL 101 OKEY",
    status: "online",
    rooms: rooms.size
  });
});

function makeRoomCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function roomPlayers(room) {
  return room.players.map(p => ({
    id: p.id,
    name: p.name,
    ready: p.ready
  }));
}

io.on("connection", socket => {
  console.log("Oyuncu bağlandı:", socket.id);

  socket.on("createRoom", (data = {}, callback = () => {}) => {
    const name = String(data.name || "Oyuncu").slice(0, 20);

    let code;
    do {
      code = makeRoomCode();
    } while (rooms.has(code));

    const room = {
      code,
      players: [{
        id: socket.id,
        name,
        ready: false
      }],
      started: false
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    callback({
      success: true,
      code,
      players: roomPlayers(room)
    });

    io.to(code).emit("roomUpdate", {
      code,
      players: roomPlayers(room)
    });
  });

  socket.on("joinRoom", (data = {}, callback = () => {}) => {
    const code = String(data.code || "").toUpperCase();
    const name = String(data.name || "Oyuncu").slice(0, 20);
    const room = rooms.get(code);

    if (!room) {
      return callback({ success: false, error: "Oda bulunamadı." });
    }

    if (room.players.length >= 4) {
      return callback({ success: false, error: "Oda dolu." });
    }

    if (room.started) {
      return callback({ success: false, error: "Oyun başlamış." });
    }

    if (socket.data.roomCode) {
      return callback({ success: false, error: "Zaten bir odadasın." });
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

    io.to(code).emit("roomUpdate", {
      code,
      players: roomPlayers(room)
    });
  });

  socket.on("setReady", (ready) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);

    if (!room || room.started) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    player.ready = Boolean(ready);

    io.to(code).emit("roomUpdate", {
      code,
      players: roomPlayers(room)
    });
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);

    if (!room) return;

    room.players = room.players.filter(
      player => player.id !== socket.id
    );

    if (room.players.length === 0) {
      rooms.delete(code);
    } else {
      io.to(code).emit("roomUpdate", {
        code,
        players: roomPlayers(room)
      });
    }

    console.log("Oyuncu ayrıldı:", socket.id);
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("KRAL 101 OKEY sunucusu çalışıyor:", PORT);
});
