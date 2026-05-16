const { Server, Socket } = require("socket.io");
const http = require("http");
const io = new Server();
console.log("Server emit exists:", !!Server.prototype.emit);
console.log("Socket emit exists:", !!Socket.prototype.emit);
const bo = io.to("room");
console.log("BroadcastOperator emit exists:", !!bo.constructor.prototype.emit);
