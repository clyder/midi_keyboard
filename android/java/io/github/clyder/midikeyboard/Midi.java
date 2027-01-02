package io.github.clyder.midikeyboard;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Log;
import java.io.IOException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;

/**
 * Finds MIDI keyboards and passes on what they play. USB keyboards appear by themselves. Bluetooth ones have to be
 * searched for and opened by the app. Everything here runs on the main thread, except receiving notes.
 */
class Midi {
    interface Listener {
        /** Sends the page a list of arguments, written as JavaScript. */
        void send(String arguments);
    }

    static final String[] BLUETOOTH_PERMISSIONS = Build.VERSION.SDK_INT >= 31
            ? new String[] {Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}
            : new String[] {Manifest.permission.ACCESS_FINE_LOCATION};
    /** Every Bluetooth MIDI keyboard announces this service. */
    private static final ParcelUuid MIDI_SERVICE = ParcelUuid.fromString("03B80E5A-EDE8-4B33-A751-6CE34EC4C700");
    private static final int SEARCH_TIME = 20000;
    private static final int CONNECT_TIME = 15000;

    private final Activity activity;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final MidiManager manager;
    private final BluetoothManager bluetooth;
    private final Map<Integer, MidiDevice> open = new HashMap<Integer, MidiDevice>();
    private final Set<Integer> opening = new HashSet<Integer>();
    private boolean started;
    private boolean closed;
    private BluetoothLeScanner scanner;
    /** The address of the Bluetooth keyboard that is being connected. */
    private String connecting;

    Midi(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        manager = (MidiManager) activity.getSystemService(Context.MIDI_SERVICE);
        bluetooth = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
    }

    boolean mayUseBluetooth() {
        for (String permission : BLUETOOTH_PERMISSIONS) {
            if (activity.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    void onBluetoothAnswer() {
        if (mayUseBluetooth()) search();
        else state("denied");
    }

    /** Opens the keyboards that Android already knows, and every one that is plugged in later. */
    void start() {
        if (manager == null) {
            state("unsupported");
            return;
        }
        if (started) return;
        started = true;
        manager.registerDeviceCallback(new MidiManager.DeviceCallback() {
            @Override
            public void onDeviceAdded(MidiDeviceInfo info) {
                openKnown(info);
            }

            @Override
            public void onDeviceRemoved(MidiDeviceInfo info) {
                remove(info.getId());
            }
        }, main);
        for (MidiDeviceInfo info : manager.getDevices()) openKnown(info);
    }

    /** Looks for a Bluetooth keyboard and connects the first one found. */
    void search() {
        if (manager == null || closed || scanner != null || connecting != null) return;
        BluetoothAdapter adapter = bluetooth == null ? null : bluetooth.getAdapter();
        if (adapter == null) {
            state("none");
            return;
        }
        if (!adapter.isEnabled()) {
            state("bluetoothOff");
            return;
        }
        try {
            // A keyboard the phone is already connected to no longer announces itself.
            for (BluetoothDevice device : bluetooth.getConnectedDevices(BluetoothProfile.GATT)) {
                if (isMidi(device) && !isOpen(device)) {
                    connect(device);
                    return;
                }
            }
            scanner = adapter.getBluetoothLeScanner();
            if (scanner == null) {
                state("bluetoothOff");
                return;
            }
            // Without a filter, because some phones then overlook keyboards that announce MIDI in their second message.
            scanner.startScan(null,
                    new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), found);
            state("searching");
            main.postDelayed(searchOver, SEARCH_TIME);
        } catch (SecurityException taken) {
            scanner = null;
            state("denied");
        }
    }

    void close() {
        closed = true;
        stopSearch();
        main.removeCallbacksAndMessages(null);
        for (MidiDevice device : open.values()) shut(device);
        open.clear();
    }

    private final Runnable searchOver = new Runnable() {
        @Override
        public void run() {
            stopSearch();
            state("none");
        }
    };

    private final Runnable connectOver = new Runnable() {
        @Override
        public void run() {
            connecting = null;
            state("none");
        }
    };

    private void stopSearch() {
        main.removeCallbacks(searchOver);
        if (scanner == null) return;
        try {
            scanner.stopScan(found);
        } catch (RuntimeException off) {
            // Bluetooth was switched off or taken away meanwhile, which also ends the search.
        }
        scanner = null;
    }

    private final ScanCallback found = new ScanCallback() {
        @Override
        public void onScanResult(int type, ScanResult result) {
            ScanRecord record = result.getScanRecord();
            List<ParcelUuid> services = record == null ? null : record.getServiceUuids();
            if (scanner == null || services == null || !services.contains(MIDI_SERVICE)) return;
            stopSearch();
            connect(result.getDevice());
        }

        @Override
        public void onScanFailed(int error) {
            Log.w("Midi", "Bluetooth search failed: " + error);
            stopSearch();
            state("none");
        }
    };

    private static boolean isMidi(BluetoothDevice device) {
        ParcelUuid[] services = device.getUuids();
        if (services != null) for (ParcelUuid service : services) if (service.equals(MIDI_SERVICE)) return true;
        String name = device.getName();
        return name != null && name.toLowerCase().matches(".*(midi|microkey|nanokey).*");
    }

    private boolean isOpen(BluetoothDevice device) {
        for (MidiDevice midi : open.values()) {
            BluetoothDevice other = midi.getInfo().getProperties().getParcelable(MidiDeviceInfo.PROPERTY_BLUETOOTH_DEVICE);
            if (device.equals(other)) return true;
        }
        return false;
    }

    private void connect(final BluetoothDevice device) {
        connecting = device.getAddress();
        state("searching");
        main.postDelayed(connectOver, CONNECT_TIME);
        manager.openBluetoothDevice(device, new MidiManager.OnDeviceOpenedListener() {
            @Override
            public void onDeviceOpened(MidiDevice midi) {
                if (device.getAddress().equals(connecting)) {
                    connecting = null;
                    main.removeCallbacks(connectOver);
                }
                if (midi != null) listen(midi);
                else state("none");
            }
        }, main);
    }

    private void openKnown(final MidiDeviceInfo info) {
        // Virtual devices are other apps. Ports are named from the keyboard's side, so its keys are an output.
        if (info.getType() == MidiDeviceInfo.TYPE_VIRTUAL || info.getOutputPortCount() == 0) return;
        // The one being connected is handled when its own connection is ready.
        if (info.getType() == MidiDeviceInfo.TYPE_BLUETOOTH && connecting != null) return;
        if (open.containsKey(info.getId()) || !opening.add(info.getId())) return;
        manager.openDevice(info, new MidiManager.OnDeviceOpenedListener() {
            @Override
            public void onDeviceOpened(MidiDevice midi) {
                opening.remove(info.getId());
                if (midi != null) listen(midi);
            }
        }, main);
    }

    private void listen(MidiDevice device) {
        MidiDeviceInfo info = device.getInfo();
        final int id = info.getId();
        if (closed || open.containsKey(id)) {
            shut(device);
            return;
        }
        int ports = 0;
        for (int port = 0; port < info.getOutputPortCount(); port++) {
            MidiOutputPort output = device.openOutputPort(port);
            if (output == null) continue;
            ports++;
            final String source = id + "." + port;
            output.connect(new MidiReceiver() {
                @Override
                public void onSend(byte[] data, int offset, int count, long time) {
                    final StringBuilder bytes = new StringBuilder(count * 4);
                    for (int i = 0; i < count; i++) bytes.append(i == 0 ? "" : ",").append(data[offset + i] & 0xff);
                    main.post(new Runnable() {
                        @Override
                        public void run() {
                            if (!closed) listener.send("'data'," + id + ",'" + source + "',[" + bytes + "]");
                        }
                    });
                }
            });
        }
        if (ports == 0) {
            shut(device);
            return;
        }
        open.put(id, device);
        listener.send("'added'," + id + "," + JSONObject.quote(name(info)));
    }

    private static String name(MidiDeviceInfo info) {
        Bundle about = info.getProperties();
        for (String key : new String[] {MidiDeviceInfo.PROPERTY_PRODUCT, MidiDeviceInfo.PROPERTY_NAME}) {
            String name = about.getString(key);
            if (name != null && !name.trim().isEmpty()) return name.trim();
        }
        return "MIDI keyboard";
    }

    private void remove(int id) {
        MidiDevice device = open.remove(id);
        if (device == null) return;
        shut(device);
        listener.send("'removed'," + id);
    }

    private static void shut(MidiDevice device) {
        try {
            device.close();
        } catch (IOException gone) {
            // It is already closed.
        }
    }

    private void state(String state) {
        listener.send("'state'," + JSONObject.quote(state));
    }
}
