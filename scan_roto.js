const { SerialPort } = require('serialport');

const SYSEX_START = 0xF0;
const SYSEX_END = 0xF7;
const MELBOURNE_ID = [0x00, 0x22, 0x03];
const ROTO_ID = 0x02;
const HEADER = [SYSEX_START, ...MELBOURNE_ID, ROTO_ID];
const CMD_GENERAL = 0x0A;
const SC_DAW_STARTED = 0x01;

const MSG_DAW_STARTED = [...HEADER, CMD_GENERAL, SC_DAW_STARTED, SYSEX_END];

function printHex(bytes) {
    return bytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

async function scanPorts() {
    const ports = await SerialPort.list();
    const rotoPorts = ports.filter(p => 
        (p.manufacturer && p.manufacturer.toUpperCase().includes('MELBOURNE')) ||
        (p.path.includes('usbmodem'))
    );

    if (rotoPorts.length === 0) {
        console.log("No Roto/Melbourne ports found.");
        return;
    }

    console.log(`Found ${rotoPorts.length} candidate ports. Scanning...`);

    const BAUD_RATES = [115200, 31250, 9600, 57600, 38400];

    // Helper to try a specific port and baud
    const tryPort = (path, baud) => {
        console.log(`Trying [${path}] at ${baud} baud...`);
        const port = new SerialPort({ 
            path: path, 
            baudRate: baud, 
            autoOpen: false 
        });

        port.open(err => {
            if (err) {
                console.log(`[${path}] Error opening: ${err.message}`);
                return;
            }
            
            // Disable flow control
            port.set({ dtr: false, rts: false });

            port.on('data', data => {
                console.log(`[${path}@${baud}] RECEIVED: ${printHex([...data])}`);
                console.log(`[${path}@${baud}] ASCII: ${data.toString('ascii')}`);
            });

            // Send DAW STARTED
            console.log(`[${path}@${baud}] Sending DAW STARTED...`);
            port.write(Buffer.from(MSG_DAW_STARTED));

            // Send it a few times
            let count = 0;
            const interval = setInterval(() => {
                if (!port.isOpen || count++ > 5) {
                    clearInterval(interval);
                    port.close(() => console.log(`[${path}@${baud}] Closed.`));
                    return;
                }
                port.write(Buffer.from(MSG_DAW_STARTED));
            }, 500);
        });
    };

    // Launch parallel attempts
    rotoPorts.forEach(p => {
        BAUD_RATES.forEach(baud => {
            // Stagger them slightly to avoid log mess
            setTimeout(() => tryPort(p.path, baud), Math.random() * 1000);
        });
    });
}

scanPorts();

