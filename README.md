# Roto Control Test

A simple project to experiment with the **Roto Control** motorized controller by **Melbourne Instruments**.

## Purpose

The goal of this repository is to reverse engineer and test the communication protocol for the Roto Control unit, specifically focusing on:
- SysEx handshake and display updates (LCDs).
- Motorized fader/knob control.

## Documentation

Key findings regarding the SysEx API, handshake flow, and motor control quirks are documented in:
- [ROTO_PROTOCOL_NOTES.md](./ROTO_PROTOCOL_NOTES.md)

## Usage

Install dependencies:
```bash
npm install
```

Run the test scripts to verify communication:
```bash
# Test display updates and basic connection (Best in MIX Mode)
node roto_test.js
```

## Dependencies
- `midi` - For USB MIDI communication.
- `serialport` - Used for initial serial sniffing (though the device primarily uses MIDI).
