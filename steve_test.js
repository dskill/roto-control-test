const midi = require('midi');

// --- MIDI Setup ---
const input = new midi.Input();
const output = new midi.Output();

// --- Constants ---
const SYSEX_START = 0xF0;
const SYSEX_END = 0xF7;
const MELBOURNE_ID = [0x00, 0x22, 0x03];
const ROTO_ID = 0x02;
const HEADER = [SYSEX_START, ...MELBOURNE_ID, ROTO_ID];

const CMD_GENERAL = 0x0A;
const CMD_MIX = 0x0C;
const SC_DAW_STARTED = 0x01;
const SC_PING_DAW = 0x02;
const SC_DAW_PING_RESPONSE = 0x03;
const SC_ROTO_DAW_CONNECTED = 0x0C;
const SC_TRACK_DETAILS = 0x07;
const SC_TRACK_DETAILS_END = 0x08;

// --- Helper Functions ---

function to14Bit(val) {
    // BIG ENDIAN for SysEx (Track Index)
    return [(val >> 7) & 0x7F, val & 0x7F];
}

function toAsciiPadded(str, length = 13) {
    const safeStr = str || "";
    const bytes = [];
    for (let i = 0; i < length; i++) {
        if (i < safeStr.length) {
            bytes.push(safeStr.charCodeAt(i) & 0x7F);
        } else {
            bytes.push(0x20); // Space padding
        }
    }
    return bytes;
}

function buildSysEx(cmdType, subCmd, data = []) {
    return [...HEADER, cmdType, subCmd, ...data, SYSEX_END];
}

function findRotoPort(midiIO) {
    const portCount = midiIO.getPortCount();
    for (let i = 0; i < portCount; i++) {
        const name = midiIO.getPortName(i);
        if (name.toUpperCase().includes('ROTO')) return i;
    }
    return -1;
}

// --- Communication ---

function sendToRoto(msg) {
    output.sendMessage(msg);
}

function sendTrackDetails(index, name, color) {
    const ti = to14Bit(index);
    const tn = toAsciiPadded(name, 13);
    const data = [...ti, ...tn, color & 0x7F, 0x00]; // GT=0
    sendToRoto(buildSysEx(CMD_GENERAL, SC_TRACK_DETAILS, data));
}

function sendTrackDetailsEnd() {
    sendToRoto(buildSysEx(CMD_GENERAL, SC_TRACK_DETAILS_END));
}

function setMotor(index, value14bit) {
    const channel = 0xBF; // Ch 16
    const ccMsb = 12 + index;
    const ccLsb = ccMsb + 32;
    
    const msb = (value14bit >> 7) & 0x7F;
    const lsb = value14bit & 0x7F;
    
    output.sendMessage([channel, ccMsb, msb]);
    output.sendMessage([channel, ccLsb, lsb]);
}

// --- Main Logic ---

const WORDS = ["Hi", "Steve", "This", "Is", "A", "Very", "Cool", "Toy"];
const COLORS = [10, 20, 30, 40, 50, 15, 25, 35]; // Diverse colors

let isConnected = false;
let animationFrame = 0;
let activeKnobs = 0; // How many knobs are currently active (0-8)

function startSteveSequence() {
    console.log("\n--- STEVE TEST SEQUENCE STARTING ---");
    console.log("Look at the Roto-Control! (Ensure MIX MODE is active)");

    // 1. Clear all first (Blackout)
    console.log("Blackout...");
    for (let i = 0; i < 8; i++) {
        sendTrackDetails(i, "", 0); // Color 0 = Off?
        setMotor(i, 0); // Reset to bottom
    }
    sendTrackDetailsEnd();

    // 2. Wait 2 seconds, then start Progressive Introduction
    setTimeout(() => {
        console.log("Starting Intro...");
        let introInterval = setInterval(() => {
            if (activeKnobs < 8) {
                const i = activeKnobs;
                console.log(`Introducing: ${WORDS[i]}`);
                sendTrackDetails(i, WORDS[i], COLORS[i]);
                sendTrackDetailsEnd();
                activeKnobs++;
            } else {
                clearInterval(introInterval);
                console.log("All active! Wiggling...");
            }
        }, 600);
        
        // Start animating immediately (activeKnobs starts at 0, so logic holds)
        setInterval(animate, 50);
        
    }, 2000);
}

function animate() {
    animationFrame++;
    const time = animationFrame * 0.1; // Time scaler

    for (let i = 0; i < 8; i++) {
        // Only animate if this knob has been introduced
        if (i >= activeKnobs) {
            continue;
        }

        // Create a wave pattern
        // Sine wave offset by index to create a travelling wave
        // Math.sin returns -1 to 1. Map to 0 to 16383.
        
        const offset = i * 0.8; // Phase offset per knob
        const wave = Math.sin(time + offset); // -1 to 1
        
        // Add a secondary faster wobble
        const wobble = Math.sin(time * 3 + i) * 0.2;
        
        // Combine and normalize
        let combined = (wave + wobble); 
        // Clamp mostly to -1 to 1 range, map to 0-16383
        // Center is 8192. Amplitude 6000 (so it doesn't hit hard stops)
        
        let val = 8192 + (combined * 6000);
        if (val < 0) val = 0;
        if (val > 16383) val = 16383;
        
        setMotor(i, Math.floor(val));
        
        // Occasionally update color/text to make it blink/alive?
        // Let's shift colors every few seconds
        if (animationFrame % 20 === 0) { // Every second (at 20fps)
             // Cycle colors
             const colorIdx = (i + Math.floor(animationFrame / 20)) % COLORS.length;
             sendTrackDetails(i, WORDS[i], COLORS[colorIdx]);
        }
    }
    
    // Batch commit LCD updates every second
    if (animationFrame % 20 === 0) {
        sendTrackDetailsEnd();
    }
}

// --- Initialization ---

const inputPort = findRotoPort(input);
const outputPort = findRotoPort(output);

if (inputPort === -1 || outputPort === -1) {
    console.error("Roto-Control not found!");
    process.exit(1);
}

console.log(`Opening Roto-Control on ports ${inputPort}/${outputPort}`);
input.openPort(inputPort);
output.openPort(outputPort);
input.ignoreTypes(false, false, false);

// Handshake Listener
input.on('message', (dt, msg) => {
    // Ignore Clock
    if (msg[0] === 0xF8 || msg[0] === 0xFE) return;

    // Check for PING DAW (0A 02)
    if (msg[0] === SYSEX_START && msg[5] === CMD_GENERAL && msg[6] === SC_PING_DAW) {
        console.log("Received PING. Sending Response...");
        sendToRoto(buildSysEx(CMD_GENERAL, SC_DAW_PING_RESPONSE, [0x01]));
    }
    
    // Check for CONNECTED (0A 0C)
    if (msg[0] === SYSEX_START && msg[5] === CMD_GENERAL && msg[6] === SC_ROTO_DAW_CONNECTED) {
        if (!isConnected) {
            console.log("Connected!");
            isConnected = true;
            // Give it a moment to settle then start
            setTimeout(startSteveSequence, 500);
        }
    }
});

// Start Handshake
console.log("Sending DAW STARTED...");
sendToRoto(buildSysEx(CMD_GENERAL, SC_DAW_STARTED));

// Keep alive
setInterval(() => {}, 10000);

