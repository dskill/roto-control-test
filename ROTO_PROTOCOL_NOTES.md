# Roto-Control Protocol Findings

## 1. Connection & Transport
*   **Interface**: The device communicates via **USB MIDI Class**, not USB Serial (CDC).
    *   You must use a MIDI library (e.g., `midi`, `navigator.requestMIDIAccess`) to find the port named "Roto-Control".
    *   The `/dev/tty.usbmodem` serial port is likely for firmware updates or debugging and ignores API commands.

## 2. Handshake Flow (Required)
To initialize the DAW integration, you must perform this handshake:
1.  **DAW -> Roto**: Send `DAW STARTED` (SysEx `0A 01`).
2.  **Roto -> DAW**: Returns `PING DAW` (SysEx `0A 02`).
3.  **DAW -> Roto**: Reply with `DAW PING RESPONSE` (SysEx `0A 03 <DAW_ID>`).
    *   `DAW_ID`: `01` (Ableton), `02` (Bitwig).
4.  **Roto -> DAW**: Returns `ROTO-DAW CONNECTED` (SysEx `0A 0C`).

## 3. SysEx Message Format
*   **Header**: `F0 00 22 03 02` (Melbourne Instruments ID + Roto Device ID).
*   **Endianness**: 14-bit values (e.g., Track Index) must be **Big Endian (MSB First)**.
    *   *Note: This contradicts standard MIDI Data usage but was required for Track Index > 0 to work.*
    *   Example Track 1: `00 01`.
*   **Text Strings**: 13-byte ASCII.
    *   Must be padded with **Spaces (`0x20`)**, not Nulls (`0x00`).
*   **Commit**: When sending `TRACK DETAILS`, you must send `TRACK DETAILS END` (08) after the batch for the display to update.

## 4. Display Control (LCDs)
To update track names/colors (MIX Mode):
1.  Ensure device is in **MIX Mode** (Press physical Mode button).
2.  Send `TRACK DETAILS` (07) for each track.
3.  Send `TRACK DETAILS END` (08) to commit.

**Track Details Packet:**
`F0 00 22 03 02 0A 07 <TI:2> <TN:13> <CS:1> <GT:1> F7`
*   `TI`: Track Index (2 bytes, Big Endian).
*   `TN`: Track Name (13 bytes, Space Padded).
*   `CS`: Color Index (0-52). Use >0 for visibility.
*   `GT`: Grouped (0/1).

## 5. Motor Control (Knobs)
Motorized feedback behaves differently than SysEx configuration.
*   **Channel**: Channel 16 (`0xBF`).
*   **Type**: 14-bit High-Resolution Control Change (CC).
*   **Mapping**:
    *   Knob 0: CC 12 (MSB) / CC 44 (LSB)
    *   Knob 1: CC 13 (MSB) / CC 45 (LSB)
    *   ...
    *   Knob 7: CC 19 (MSB) / CC 51 (LSB)
*   **Value**: 0 - 16383.
    *   Send MSB (`val >> 7`) to CC `x`.
    *   Send LSB (`val & 0x7F`) to CC `x + 32`.

*Note: Previous attempts using Channel 1 (Standard Volume) or SysEx Learn Params did not move the motors reliably in Mix Mode.*

## 6. Example Code Snippets

### Set Track Name
```javascript
function setTrackName(index, name, color) {
    // Big Endian Index
    const idxBytes = [ (index >> 7) & 0x7F, index & 0x7F ]; 
    
    // Space Padded Name
    const nameBytes = Buffer.alloc(13, 0x20);
    nameBytes.write(name, 0, 'ascii');
    
    const msg = [0xF0, 0x00, 0x22, 0x03, 0x02, 0x0A, 0x07, 
                 ...idxBytes, ...nameBytes, color, 0x00, 0xF7];
    output.sendMessage(msg);
    
    // Send End Command
    output.sendMessage([0xF0, 0x00, 0x22, 0x03, 0x02, 0x0A, 0x08, 0xF7]);
}
```

### Move Knob
```javascript
function moveKnob(index, value14bit) {
    const channel = 0xBF; // Ch 16
    const ccMsb = 12 + index;
    const ccLsb = ccMsb + 32;
    
    const msb = (value14bit >> 7) & 0x7F;
    const lsb = value14bit & 0x7F;
    
    output.sendMessage([channel, ccMsb, msb]);
    output.sendMessage([channel, ccLsb, lsb]);
}
```

## 7. Known Issues & Limitations (Nov 2025)
Based on testing with `roto_test.js` and `haptic_test.js`:

1.  **Mode Dependency**:
    *   `roto_test.js` logic (setting Track Details, LCDs, Colors) **only works reliably in MIX MODE**.
    *   If the device is in **PLUGIN MODE** or **MIDI MODE**, sending Track Details does not update the LCDs.

2.  **Motor Control in Non-Mix Modes**:
    *   Sending 14-bit CC messages (Channel 16) moves the motors in **MIX MODE**.
    *   In **PLUGIN MODE** or **MIDI MODE**, sending these same CC messages **does not move the motors**.

3.  **Haptics / Plugin Mode**:
    *   We have **not yet successfully enabled haptic feedback** (Center Indent, Steps) via the SysEx API.
    *   Attempts to configure parameters via `LEARN PARAM` (0A) in Plugin Mode have not resulted in perceptible haptic changes.
    *   It is unclear if we are failing to fully enter Plugin Mode or if additional handshake/configuration steps are missing.
