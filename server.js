require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const AmiClient = require('asterisk-ami');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// AMI Setup
const ami = new AmiClient({
    reconnect: true,
    keepAlive: true
});

ami.connect(process.env.AMI_USER, process.env.AMI_PASS, {
    host: process.env.AMI_HOST,
    port: process.env.AMI_PORT
}, (err) => {
    if (err) {
        console.error('AMI Connection Error (Callback):', err);
    } else {
        console.log('AMI Connected successfully via callback');
    }
});

ami.on('connect', () => {
    console.log('Connected to Asterisk AMI (Event)');
});

ami.on('error', (err) => {
    console.error('AMI Error Event:', err);
});

// Store active channels and their mapping to sessions
const activeChannels = new Map();

// Helper to wrap AMI actions in Promises
const sendAmiAction = (action) => {
    return new Promise((resolve, reject) => {
        ami.action(action, (err, res) => {
            if (err) reject(err);
            else resolve(res);
        });
    });
};

ami.on('event', (event) => {
    // console.log('AMI Event:', event.Event);
    if (event.Event === 'Newchannel') {
        io.emit('ami_event', { type: 'NEW_CHANNEL', data: event });
    }
    if (event.Event === 'Hangup') {
        io.emit('ami_event', { type: 'HANGUP', data: event });
    }
    // Track channels if needed
    if (event.Channel) {
        activeChannels.set(event.Channel, event);
    }
});

// API Routes
app.post('/api/auth', (req, res) => {
    const { username, password } = req.body;
    // Simple mock auth for demo
    if (username && password) {
        const token = jwt.sign({ username }, process.env.JWT_SECRET, { expiresIn: '1h' });
        return res.json({ token, username });
    }
    res.status(401).json({ message: 'Invalid credentials' });
});

/**
 * Merge Calls into Conference
 */
app.post('/api/call/merge', async (req, res) => {
    const { channelA, channelB, channels, room = '9000' } = req.body;
    
    // Support both old and new format
    let targetChannels = channels || [];
    if (channelA) targetChannels.push(channelA);
    if (channelB) targetChannels.push(channelB);

    if (targetChannels.length === 0) {
        return res.status(400).json({ error: 'No channels provided to merge' });
    }

    try {
        // Use Promise.all to redirect all channels concurrently
        await Promise.all(targetChannels.map(channel => 
            sendAmiAction({
                Action: 'Redirect',
                Channel: channel,
                Exten: room,
                Context: 'default',
                Priority: 1
            })
        ));

        res.json({ success: true, message: `Channels merged into room ${room}` });
    } catch (err) {
        console.error('Merge error:', err);
        res.status(500).json({ error: 'Failed to merge calls', detail: err.message });
    }
});

/**
 * Kick Participant from Conference
 */
app.post('/api/call/kick', async (req, res) => {
    const { channel } = req.body;
    try {
        await sendAmiAction({
            Action: 'Hangup',
            Channel: channel
        });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * Get Active Channels (Optional UI feature)
 */
app.get('/api/channels', (req, res) => {
    res.json(Array.from(activeChannels.values()));
});

// Socket logic
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    socket.on('disconnect', () => {
        console.log('Client disconnected');
    });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
    console.log(`Backend Server running on port ${PORT}`);
});
