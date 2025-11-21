const midi = require('midi');
const readline = require('readline');

// --- MIDI Setup ---
const input = new midi.Input();
const output = new midi.Output();

// Helper to find Roto device port
function findRotoPort(midiIO) {
    const portCount = midiIO.getPortCount();
    for (let i = 0; i < portCount; i++) {
        const name = midiIO.getPortName(i);
        console.log(`Found port ${i}: ${name}`);
        if (name.toUpperCase().includes('ROTO')) {
            return i;
        }
    }
    return -1;
}

const inputPort = findRotoPort(input);
const outputPort = findRotoPort(output);

if (inputPort === -1 || outputPort === -1) {
    console.error('Could not find ROTO-CONTROL MIDI ports. Please ensure device is connected.');
    console.log("Continuing in dry-run/simulation mode (or check your connection)");
} else {
    console.log(`Opening ROTO Input on port ${inputPort}`);
    input.openPort(inputPort);
    
    console.log(`Opening ROTO Output on port ${outputPort}`);
    output.openPort(outputPort);
}

// Ignore timing and active sensing, but NOT sysex
input.ignoreTypes(false, false, false);

// --- Constants & Helpers ---

const SYSEX_START = 0xF0;
const SYSEX_END = 0xF7;
const MELBOURNE_ID = [0x00, 0x22, 0x03];
const ROTO_ID = 0x02;
const HEADER = [SYSEX_START, ...MELBOURNE_ID, ROTO_ID];

// Command IDs from Spec
const CMD_GENERAL = 0x0A;
const CMD_PLUGIN = 0x0B;
const CMD_MIX = 0x0C;

// Sub-commands
const SC_DAW_STARTED = 0x01;
const SC_PING_DAW = 0x02;
const SC_DAW_PING_RESPONSE = 0x03;
const SC_ROTO_DAW_CONNECTED = 0x0C;
const SC_NUM_PLUGINS = 0x02;
const SC_FIRST_PLUGIN = 0x03;
const SC_SET_FIRST_PLUGIN = 0x04;
const SC_PLUGIN_DETAILS = 0x05;
const SC_PLUGIN_DETAILS_END = 0x06;
const SC_ROTO_SELECT_PLUGIN = 0x07;
const SC_DAW_SELECT_PLUGIN = 0x08;
const SC_NUM_TRACKS = 0x04;
const SC_FIRST_TRACK = 0x05;
const SC_TRACK_DETAILS = 0x07;
const SC_SET_DEVICE_LEARN = 0x09;
const SC_LEARN_PARAM = 0x0A;
const SC_SET_MIX_ALL_TRACKS_MODE = 0x01;

// Helper: Build SysEx Message
function buildSysEx(cmdType, subCmd, data = []) {
    return [...HEADER, cmdType, subCmd, ...data, SYSEX_END];
}

// Global Toggle for Endianness (Debug)
let useLittleEndian = false; // Big Endian (MSB, LSB) seems required for SysEx Track Index 

// Helper: Convert integer to 7-bit pair
// Toggleable for debugging
function to14Bit(val) {
    if (useLittleEndian) {
        return [val & 0x7F, (val >> 7) & 0x7F]; // LSB, MSB
    } else {
        return [(val >> 7) & 0x7F, val & 0x7F]; // MSB, LSB
    }
}

// Helper: String to ASCII bytes (0D/13 length padded)
function toAsciiPadded(str, length = 13) {
    // Ensure string is not undefined or null
    const safeStr = str || "";
    const bytes = [];
    for (let i = 0; i < length; i++) {
        if (i < safeStr.length) {
            bytes.push(safeStr.charCodeAt(i) & 0x7F);
        } else {
            bytes.push(0x20); // Pad with SPACE (0x20) instead of NULL (0x00)
        }
    }
    return bytes;
}

// Helper: Print Byte Array as Hex
function printHex(bytes) {
    return bytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

// --- Handshake & Event Handling ---

let isConnected = false;

// Listen for messages
input.on('message', (deltaTime, message) => {
    // Filter out MIDI Clock (F8) and Active Sensing (FE) to clean up logs
    if (message[0] === 0xF8 || message[0] === 0xFE) return;

    console.log(`Received: ${printHex(message)}`);
    
    // Check if SysEx
    if (message[0] === SYSEX_START && message[message.length - 1] === SYSEX_END) {
        // Basic validation of header
        // Header length 5: F0 00 22 03 02
        const headerMatches = message.slice(0, 5).every((val, idx) => val === HEADER[idx]);
        
        if (headerMatches) {
            const cmdType = message[5];
            const subCmd = message[6];
            
            // Route commands
            if (cmdType === CMD_GENERAL) {
                handleGeneralCommand(subCmd, message);
            } else if (cmdType === CMD_PLUGIN) {
                console.log(`Received PLUGIN command: ${subCmd.toString(16)}`);
            } else if (cmdType === CMD_MIX) {
                console.log(`Received MIX command: ${subCmd.toString(16)}`);
            }
        }
    }
});

function sendToRoto(msg) {
    output.sendMessage(msg);
}

function handleGeneralCommand(subCmd, message) {
    switch (subCmd) {
        case SC_PING_DAW:
            console.log("Received PING DAW. Sending DAW PING RESPONSE...");
            sendDawPingResponse();
            break;
        case SC_ROTO_DAW_CONNECTED:
            // Only start if we haven't already (debounce/state check)
            if (!isConnected) {
                console.log("Received ROTO-DAW CONNECTED. Connection established!");
                isConnected = true;
                startDemoSequence();
            }
            break;
        default:
            console.log(`Received GENERAL command: ${subCmd.toString(16)}`);
            break;
    }
}

function sendDawStarted() {
    console.log("Sending DAW STARTED...");
    const msg = buildSysEx(CMD_GENERAL, SC_DAW_STARTED);
    sendToRoto(msg);
}

function sendDawPingResponse() {
    // 01 = Ableton Live, 02 = Bitwig. Let's mimic Ableton (01)
    const DAW_TYPE = 0x01; 
    const msg = buildSysEx(CMD_GENERAL, SC_DAW_PING_RESPONSE, [DAW_TYPE]);
    sendToRoto(msg);
}

// --- Feature Implementation ---

// Helper: Send DAW SELECT TRACK (04)
function sendDawSelectTrack(index) {
    // DAW SELECT TRACK: 04 <TI:2 TN:0D CS GT>
    // Wait, Spec 4.4 is "DAW SELECT TRACK: 04 <TI:2 TN:0D CS GT>"
    // This looks identical to TRACK DETAILS?
    // Let's check spec again.
    // 4.4 DAW SELECT TRACK: 04 <TI:2 TN:0D CS GT>
    // TI = Track Index
    // TN = Track Name
    // CS = Colour Scheme
    // GT = Grouped
    
    // So when we select a track, we re-send its details?
    // Let's implement it.
    
    const ti = to14Bit(index);
    const tn = toAsciiPadded("Selected", 13); // Just a dummy name or re-use
    const cs = 10;
    const gt = 0;
    
    // Let's try sending just the index if the above is too verbose, 
    // BUT we must follow spec format.
    
    const data = [...ti, ...tn, cs, gt];
    // Command 04 in MIX group? No, wait.
    // 2.9 ROTO SELECT TRACK: 09 (From ROTO)
    // 4.4 DAW SELECT TRACK: 04 (From DAW, in MIX Commands 0C)
    
    const msg = buildSysEx(CMD_MIX, 0x04, data);
    console.log(`Sending DAW Select Track ${index}...`);
    sendToRoto(msg);
}

// Set Mix All Tracks Mode (01)
function setMixAllTracksMode(mode = 0) {
    // 4.1 SET MIX ALL TRACKS MODE: 01 <AM KM SM SI>
    // AM: All Tracks Mode (0=Audio, 1=Return)
    // KM: Knob Mode (0=Level, 1=Pan, 2=Send)
    // SM: Switch Mode (0=Mute, 1=Solo, 2=Arm)
    // SI: Send Index (0)
    
    // Defaulting to: Audio Tracks, Level Control, Mute Switches
    const data = [mode, 0x00, 0x00, 0x00];
    const msg = buildSysEx(CMD_MIX, SC_SET_MIX_ALL_TRACKS_MODE, data);
    console.log("Sending Set Mix All Tracks Mode...");
    sendToRoto(msg);
}

// Set Num Plugins (02)
function setNumPlugins(numPlugins) {
    // 3.2 NUM PLUGINS: 02 <NP>
    const msg = buildSysEx(CMD_PLUGIN, SC_NUM_PLUGINS, [numPlugins]);
    console.log(`Sending Num Plugins: ${numPlugins}`);
    sendToRoto(msg);
}

// Set First Plugin (03)
function setFirstPlugin(firstPluginIndex) {
    // 3.3 FIRST PLUGIN: 03 <FP>
    const msg = buildSysEx(CMD_PLUGIN, SC_FIRST_PLUGIN, [firstPluginIndex]);
    console.log(`Sending First Plugin Index: ${firstPluginIndex}`);
    sendToRoto(msg);
}

// Send Plugin Details (05)
function sendPluginDetails(index, name, isEnabled = 1) {
    // 3.5 PLUGIN DETAILS: 05 <PI PH:8 PE PN:0D PT NP>
    // PI: Index (1 byte)
    // PH: Hash (8 bytes - Spec says 8, though we used 6 for params? Let's check)
    //     Spec 3.5 says "PH = PLUGIN hash". It doesn't specify length explicitly in bullet but <PH:8> implies 8 bytes.
    // PE: Enabled (1 byte)
    // PN: Name (13 bytes)
    // PT: Type (0=Normal)
    // NP: Num Macro Pages (0)
    
    const pi = index;
    // Use non-zero hash for plugin so Roto treats it as valid/loaded
    const ph = [0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF, 0x11, 0x22]; 
    const pe = isEnabled ? 1 : 0;
    const pn = toAsciiPadded(name, 13);
    const pt = 0; // Normal
    const np = 0; // Not macro
    
    const data = [pi, ...ph, pe, ...pn, pt, np];
    const msg = buildSysEx(CMD_PLUGIN, SC_PLUGIN_DETAILS, data);
    console.log(`Sending Plugin Details: ${index} - ${name}`);
    sendToRoto(msg);
}

// Send Plugin Details End (06)
function sendPluginDetailsEnd() {
    // 3.6 PLUGIN DETAILS END: 06
    const msg = buildSysEx(CMD_PLUGIN, SC_PLUGIN_DETAILS_END);
    console.log("Sending Plugin Details End");
    sendToRoto(msg);
}

// Set Num Tracks (04)
function setNumTracks(numTracks) {
    // 2.4 NUM TRACKS: 04 <NT:2>
    const nt = to14Bit(numTracks);
    const msg = buildSysEx(CMD_GENERAL, SC_NUM_TRACKS, nt);
    console.log(`Sending Num Tracks: ${numTracks}`);
    sendToRoto(msg);
}

// Set First Track (05)
function setFirstTrack(firstTrackIndex) {
    // 2.5 FIRST TRACK: 05 <FT:2>
    const ft = to14Bit(firstTrackIndex);
    const msg = buildSysEx(CMD_GENERAL, SC_FIRST_TRACK, ft);
    console.log(`Sending First Track Index: ${firstTrackIndex}`);
    sendToRoto(msg);
}

// Send Track Details End (08)
function sendTrackDetailsEnd() {
    // 2.8 TRACK DETAILS END: 08
    const msg = buildSysEx(CMD_GENERAL, 0x08);
    console.log("Sending Track Details End");
    sendToRoto(msg);
}

// Set Track Details
function setTrackDetails(index, name, colorIndex = 0, isGrouped = 0) {
    // TRACK DETAILS: 07 <TI:2 TN:0D CS GT>
    // TI: Track Index (2 bytes, 7-bit)
    // TN: Track Name (13 bytes, ASCII, padded)
    // CS: Color Scheme (1 byte)
    // GT: Grouped Track (1 byte: 00 or 01)
    
    const ti = to14Bit(index);
    const tn = toAsciiPadded(name, 13);
    const cs = colorIndex & 0x7F;
    const gt = isGrouped ? 0x01 : 0x00;
    
    const data = [...ti, ...tn, cs, gt];
    const msg = buildSysEx(CMD_GENERAL, SC_TRACK_DETAILS, data);
    
    console.log(`Sending Track Details for Track ${index} ("${name}")`);
    sendToRoto(msg);
}

// Set Device Learn (09)
function setDeviceLearn(isLearning) {
    // 3.9 SET DEVICE LEARN: 09 <DL>
    const dl = isLearning ? 0x01 : 0x00;
    const msg = buildSysEx(CMD_PLUGIN, SC_SET_DEVICE_LEARN, [dl]);
    console.log(`Sending Set Device Learn: ${isLearning}`);
    sendToRoto(msg);
}

// Set Param Value (using LEARN PARAM / Control update simulation)
// The spec says "LEARN PARAM" is sent FROM DAW.
// Command 0A: LEARN PARAM
// <PI:2 PH:6 MP CI NS PP:2 PN:0D SN:NS*0D>
function setParamValue(paramIndex, paramValue, paramName, steps = 0, isCenter = 0) {
    // PI: Param Index (2 bytes)
    // PH: Param Hash (6 bytes)
    // MP: Macro Param (1 byte)
    // CI: Center Indent (1 byte)
    // NS: Number of steps (1 byte). Spec: "00 or 02 – 18"
    // PP: Param Position (2 bytes: 0-16383)
    // PN: Param Name (13 bytes)
    // SN: Step Names (array of NS strings, if NS <= 10)

    const pi = to14Bit(paramIndex);
    
    // Use a non-zero hash. Just some fixed bytes to make it look "real".
    // If hash is 0, device might treat as unmapped?
    const ph = [0x12, 0x34, 0x56, 0x78, 0x9A, 0xBC]; 
    
    const mp = 0; // Not macro
    const ci = isCenter ? 1 : 0;
    const ns = steps;
    const pp = to14Bit(paramValue); // 0-16383
    const pn = toAsciiPadded(paramName, 13);
    
    // <PI:2 PH:6 MP CI NS PP:2 PN:0D>
    let data = [...pi, ...ph, mp, ci, ns, ...pp, ...pn];
    
    // Handle Step Names if NS <= 10
    if (ns > 0 && ns <= 10) {
        for (let i = 0; i < ns; i++) {
            // For demo, just generate step names "1", "2", etc.
            // In real usage, you'd pass these in.
            data = [...data, ...toAsciiPadded(`${i+1}`, 13)];
        }
    }
    
    const msg = buildSysEx(CMD_PLUGIN, SC_LEARN_PARAM, data);
    console.log(`Setting Param ${paramIndex} ("${paramName}") to ${paramValue}`);
    sendToRoto(msg);
}

// --- CLI / Interactive Mode ---

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'ROTO> '
});

rl.on('line', (line) => {
    const args = line.trim().split(' ');
    const cmd = args[0].toLowerCase();

    switch (cmd) {
        case 'track':
            // track <index> <name> [color]
            if (args.length < 3) {
                console.log('Usage: track <index> <name> [color]');
            } else {
                const idx = parseInt(args[1]);
                const name = args[2]; // Simple 1-word name for now, or use quotes handling
                const color = args[3] ? parseInt(args[3]) : 0;
                setTrackDetails(idx, name, color);
                sendTrackDetailsEnd(); // <-- ADDED: Commit the update
                console.log(`Updated Track ${idx} LCD -> Name: "${name}", Color: ${color}`);
            }
            break;
            
        case 'lcd':
            // lcd <index> <text>
            // Shortcut to update track name (LCD)
            if (args.length < 3) {
                console.log('Usage: lcd <index> <text>');
            } else {
                const lIdx = parseInt(args[1]);
                const lText = args.slice(2).join(' '); // Allow spaces
                setTrackDetails(lIdx, lText, 10); // Default color 10
                sendTrackDetailsEnd(); // <-- ADDED: Commit the update
                console.log(`Writing "${lText}" to LCD ${lIdx}`);
            }
            break;

        case 'color':
             // color <index> <val>
             if (args.length < 3) {
                console.log('Usage: color <index> <val 0-52>');
             } else {
                 const cIdx = parseInt(args[1]);
                 const cVal = parseInt(args[2]);
                 setTrackDetails(cIdx, "Color Test", cVal);
                 console.log(`Set LCD ${cIdx} Color to ${cVal}`);
             }
             break;

            
        case 'knob':
            // knob <index> <value>
            if (args.length < 3) {
                console.log('Usage: knob <index> <value 0-16383>');
            } else {
                const kIdx = parseInt(args[1]);
                const kVal = parseInt(args[2]);
                
                // Mapping based on logs:
                // Log showed: "Received: BF 0C..." -> Knob 0 sends CC 12 (0x0C)
                const ccMsb = 12 + kIdx;
                const ccLsb = ccMsb + 32; 
                const channel = 0xBF; // Channel 16
                
                const msbVal = (kVal >> 7) & 0x7F;
                const lsbVal = kVal & 0x7F;
                
                console.log(`Sending Knob ${kIdx} (14-bit): CC ${ccMsb}/${ccLsb} Val ${msbVal}/${lsbVal} on Ch 16`);
                
                output.sendMessage([channel, ccMsb, msbVal]); 
                output.sendMessage([channel, ccLsb, lsbVal]); 
                
                // Disable CC7 backup to avoid conflict
                // output.sendMessage([trackCh, 7, msbVal]); 
            }
            break;
            
        case 'plugin':
            // plugin <index>
            const pIdx = parseInt(args[1] || 0);
            console.log(`Selecting Plugin ${pIdx}...`);
            sendToRoto(buildSysEx(CMD_PLUGIN, 0x08, [pIdx, 0x00, 0x00]));
            break;
            
        case 'help':
            console.log(`
Commands:
  track <idx> <name> [color]   Set track details (e.g., track 0 Kick 10)
  knob <idx> <val> [name]      Set knob value 0-16383 (e.g., knob 0 8192 Cutoff)
  plugin <idx>                 Select plugin index
  exit                         Quit
            `);
            break;
            
        case 'endian':
            useLittleEndian = !useLittleEndian;
            console.log(`Endianness: ${useLittleEndian ? 'Little Endian (LSB, MSB)' : 'Big Endian (MSB, LSB)'}`);
            break;

        case 'exit':
            process.exit(0);
            break;
            
        case '':
            break;
            
        default:
            console.log('Unknown command. Type "help" for options.');
            break;
    }
    rl.prompt();
});


// --- Main Execution ---

function startDemoSequence() {
    console.log("Starting Demo Sequence...");
    console.log("\nIMPORTANT: Ensure Roto-Control is in MIX MODE to see Track updates.");
    
    // 0. Initialize Session Info (Num Tracks, etc)
    setTimeout(() => {
        // Removed setMixAllTracksMode(0) as spec says it is FROM ROTO only.
        // We just set up the track data:
        setNumTracks(8); 
    }, 100);
    
    setTimeout(() => {
        setFirstTrack(0); 
    }, 200);

    // 1. Set Track Names (Knob 0 - Knob 7)
    setTimeout(() => {
        for (let i = 0; i < 8; i++) {
            // Use alternating colors for visibility
            const color = 10 + (i * 5); 
            setTrackDetails(i, `Knob ${i}`, color);
        }
        sendTrackDetailsEnd(); 
    }, 1000);

    // 2. Set Knob Positions (Gradient 0 -> Max)
    setTimeout(() => {
        const maxVal = 16383;
        const step = maxVal / 7;
        
        for (let i = 0; i < 8; i++) {
            const val = Math.floor(i * step);
            
            // Send High-Res CC
            const kIdx = i;
            const kVal = val;
            const ccMsb = 12 + kIdx;
            const ccLsb = ccMsb + 32; 
            const channel = 0xBF; // Channel 16
            
            const msbVal = (kVal >> 7) & 0x7F;
            const lsbVal = kVal & 0x7F;
            
            output.sendMessage([channel, ccMsb, msbVal]); 
            output.sendMessage([channel, ccLsb, lsbVal]); 
            
            console.log(`Set Knob ${i} to ${val}`);
        }
        
        // Start CLI after demo
        console.log("\n--- Interactive Mode Ready ---");
        console.log("Type 'help' for commands. Toggle endian with 'endian'.");
        rl.prompt();
    }, 2000);
}

// Start the handshake
// Give ports a moment to open?
setTimeout(() => {
    if (inputPort !== -1 && outputPort !== -1) {
        sendDawStarted();
    } else {
        console.log("Skipping handshake (no device).");
    }
}, 1000);

// Keep process alive
setInterval(() => {}, 10000);

module.exports = {
    buildSysEx, to14Bit, toAsciiPadded, printHex,
    CMD_GENERAL, CMD_PLUGIN, CMD_MIX,
    SC_DAW_STARTED, SC_PING_DAW, SC_DAW_PING_RESPONSE, SC_ROTO_DAW_CONNECTED,
    SC_TRACK_DETAILS, SC_LEARN_PARAM
};
