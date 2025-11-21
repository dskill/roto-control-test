// NOTE THIS DOESN"T WORK RIGHT NOW


const midi = require('midi');

// --- Setup ---
const input = new midi.Input();
const output = new midi.Output();

function findRotoPort(midiIO) {
    const portCount = midiIO.getPortCount();
    for (let i = 0; i < portCount; i++) {
        const name = midiIO.getPortName(i);
        if (name.toUpperCase().includes('ROTO')) return i;
    }
    return -1;
}

const inputPort = findRotoPort(input);
const outputPort = findRotoPort(output);

if (inputPort === -1 || outputPort === -1) {
    console.error('ROTO-CONTROL not found.');
    process.exit(1);
}

input.openPort(inputPort);
output.openPort(outputPort);
input.ignoreTypes(false, false, false); // Sysex allowed

// --- Constants ---
const SYSEX_START = 0xF0;
const SYSEX_END = 0xF7;
const HEADER = [SYSEX_START, 0x00, 0x22, 0x03, 0x02];

const CMD_GENERAL = 0x0A;
const SC_DAW_STARTED = 0x01;
const SC_PING_DAW = 0x02;
const SC_DAW_PING_RESPONSE = 0x03;
const SC_ROTO_DAW_CONNECTED = 0x0C;

const CMD_PLUGIN = 0x0B;
const SC_NUM_PLUGINS = 0x02;
const SC_PLUGIN_DETAILS = 0x05;
const SC_PLUGIN_DETAILS_END = 0x06;
const SC_DAW_SELECT_PLUGIN = 0x08;
const SC_LEARN_PARAM = 0x0A;

// --- Helpers ---
function buildSysEx(cmdType, subCmd, data = []) {
    return [...HEADER, cmdType, subCmd, ...data, SYSEX_END];
}

function to14Bit(val) {
    // Big Endian for Roto Sysex 14-bit
    return [(val >> 7) & 0x7F, val & 0x7F];
}

function toAsciiPadded(str, length = 13) {
    const bytes = [];
    for (let i = 0; i < length; i++) {
        bytes.push(i < str.length ? str.charCodeAt(i) & 0x7F : 0x20);
    }
    return bytes;
}

function printHex(bytes) {
    return bytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

// --- Logic ---

let isConnected = false;

input.on('message', (deltaTime, message) => {
    // console.log(`RX: ${printHex(message)}`); // Debug RX

    // Check for PING DAW (0A 02) -> Reply with DAW PING RESPONSE (0A 03 01)
    if (message[5] === CMD_GENERAL && message[6] === SC_PING_DAW) {
        console.log("Received PING. Sending Response...");
        output.sendMessage(buildSysEx(CMD_GENERAL, SC_DAW_PING_RESPONSE, [0x01])); // 01 = Ableton
    }
    // Check for ROTO-DAW CONNECTED (0A 0C)
    else if (message[5] === CMD_GENERAL && message[6] === SC_ROTO_DAW_CONNECTED) {
        if (!isConnected) {
            console.log("Connected! Initializing Plugin State...");
            isConnected = true;
            initializePluginState();
        }
    }
});

function initializePluginState() {
    // 1. Tell Roto we have 1 Plugin
    console.log("Sending Num Plugins: 1");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_NUM_PLUGINS, [1]));

    // 2. Define Plugin 0
    const pIndex = 0;
    const pHash = [0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF, 0x11, 0x22];
    const pEnabled = 1;
    const pName = toAsciiPadded("Haptic Test");
    const pType = 0; // Normal
    const pNumMacro = 0;
    
    const pDetails = [pIndex, ...pHash, pEnabled, ...pName, pType, pNumMacro];
    console.log("Sending Plugin Details...");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_PLUGIN_DETAILS, pDetails));

    console.log("Sending Plugin Details End...");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_PLUGIN_DETAILS_END));

    // 3. Select Plugin 0 (FORCE = 1) to switch mode
    console.log("Selecting Plugin 0 (Force)...");
    // 08 <PI> <MP> <FS>
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_DAW_SELECT_PLUGIN, [0, 0, 1]));

    // 4. Give it a moment to switch, then apply Params
    setTimeout(applyParams, 500);
}

function applyParams() {
    console.log("Applying Parameters...");
    const hash = [0x11, 0x22, 0x33, 0x44, 0x55, 0x66];

    // --- Knob 0: Center Indent ---
    // CI = 1, NS = 0
    const paramIndex0 = 0;
    const data0 = [
        ...to14Bit(paramIndex0),
        ...hash, 
        0,      // MP (Macro)
        1,      // CI (Center Indent YES)
        0,      // NS (Ignored/0)
        ...to14Bit(8192), // Position
        ...toAsciiPadded("Center Snap")
    ];
    console.log("Sending Param 0: Center Snap");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_LEARN_PARAM, data0));


    // --- Knob 1: 5 Steps ---
    // CI = 0, NS = 5
    const paramIndex1 = 1;
    let data1 = [
        ...to14Bit(paramIndex1),
        ...hash,
        0,      // MP
        0,      // CI (No)
        5,      // NS (5 Steps)
        ...to14Bit(0),
        ...toAsciiPadded("5 Steps")
    ];
    // Add step names
    for(let i=0; i<5; i++) {
        data1 = [...data1, ...toAsciiPadded(`${i+1}`)];
    }
    console.log("Sending Param 1: 5 Steps");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_LEARN_PARAM, data1));

    
    // --- Knob 2: 12 Steps (Clock face?) ---
    // CI = 0, NS = 12
    const paramIndex2 = 2;
    let data2 = [
        ...to14Bit(paramIndex2),
        ...hash,
        0,
        0,
        12,
        ...to14Bit(0),
        ...toAsciiPadded("12 Steps")
    ];
    // NS > 10: No step names sent
    console.log("Sending Param 2: 12 Steps");
    output.sendMessage(buildSysEx(CMD_PLUGIN, SC_LEARN_PARAM, data2));


    console.log("\nDone. Check Knobs 0, 1, 2. Press Ctrl+C to exit.");
}

// Start Handshake
console.log("Sending DAW STARTED...");
output.sendMessage(buildSysEx(CMD_GENERAL, SC_DAW_STARTED));

// Keep alive
setInterval(() => {}, 1000);
