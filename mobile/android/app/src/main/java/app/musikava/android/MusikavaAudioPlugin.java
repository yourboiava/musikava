package app.musikava.android;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The page's side of NativeAudio (web/src/native/media.ts): commands come in through post(), what the player does goes
 * back as "audio" events, which the page hands to the same code the iPhone uses (lib/audio.ts).
 */
@CapacitorPlugin(name = "MusikavaAudio")
public class MusikavaAudioPlugin extends Plugin {

    @Override
    public void load() {
        NativeAudio.events = (event, data) -> {
            JSObject e = new JSObject();
            e.put("event", event);
            e.put("data", data);
            notifyListeners("audio", e);
        };
    }

    @PluginMethod
    public void post(PluginCall call) {
        NativeAudio.get(getContext()).command(call.getData());
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        NativeAudio.events = null;
        NativeAudio.shutdown();
    }
}
