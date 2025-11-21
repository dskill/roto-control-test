const { SerialPort } = require('serialport');

const args = process.argv.slice(2);
const portPath = args[0];

if (!portPath) {
    console.log("Usage: node serial_sniff.js <port_path>");
    SerialPort.list().then(ports => {
        ports.forEach(p => console.log(p.path, p.manufacturer));
    });
    process.exit(1);
}

console.log(`Sniffing ${portPath}...`);
const port = new SerialPort({ path: portPath, baudRate: 115200 });

port.on('open', () => {
    console.log('Port Open');
    port.set({ dtr: true, rts: true });
});

port.on('data', (data) => {
    console.log('Data:', data.toString('hex'));
    console.log('Ascii:', data.toString('ascii'));
});

port.on('error', (err) => console.error(err));

