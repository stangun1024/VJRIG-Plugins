// Built against the pinned Panako 2.1 sources. This package gives the worker
// access to the same LMDB transactions and database handles as Panako.
package be.panako.strategy.panako.storage;

import be.panako.strategy.*;
import be.panako.strategy.panako.*;
import be.panako.util.*;
import com.google.gson.*;
import org.lmdbjava.*;
import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

public final class Worker {
    private final PanakoStorageKV db;
    private final PanakoStrategy search;
    private final Map<String,Integer> ids = new HashMap<>();
    private final Set<Integer> excluded = new HashSet<>();
    private int nextId;
    private final Path temp;

    Worker(Path folder, Path temp) {
        this.temp = temp;
        Config.set(Key.STRATEGY, "PANAKO");
        Config.set(Key.PANAKO_LMDB_FOLDER, folder.toString());
        Config.set(Key.PANAKO_CACHE_TO_FILE, "FALSE");
        Config.set(Key.PANAKO_USE_CACHED_PRINTS, "FALSE");
        Config.set(Key.PANAKO_MIN_MATCH_DURATION, "2");
        search = new PanakoStrategy();
        db = PanakoStorageKV.getInstance();
        try (var tx = db.env.txnRead(); var c = db.resourceMap.openCursor(tx)) {
            while (c.seek(SeekOp.MDB_NEXT)) {
                int id = Math.toIntExact(c.key().getLong());
                ByteBuffer value = c.val();
                value.position(8);
                ids.put(UTF_8.decode(value).toString(), id);
                nextId = Math.max(nextId, id);
            }
        }
    }

    // Use VJRIG's file hash in the path field. Assign a distinct numeric ID
    // even for videos with identical filenames or identical audio tracks.
    private void register(String file, String hash) {
        if (ids.containsKey(hash)) return;
        int size = Config.getInt(Key.PANAKO_AUDIO_BLOCK_SIZE);
        int rate = Config.getInt(Key.PANAKO_SAMPLE_RATE);
        var processor = new PanakoEventPointProcessor(size);
        AudioFileUtils.decode(file, rate, size, 0, 0, 0, processor);
        List<PanakoFingerprint> prints = processor.getFingerprints();
        if (prints.isEmpty()) throw new IllegalArgumentException("音紋を抽出できません");
        int id = Math.addExact(nextId, 1);
        // Both tables commit together. On MDB_MAP_FULL no partial track remains.
        try (var tx = db.env.txnWrite()) {
            var key = ByteBuffer.allocateDirect(8).order(ByteOrder.LITTLE_ENDIAN);
            var value = ByteBuffer.allocateDirect(12);
            try (var cursor = db.fingerprints.openCursor(tx)) {
                for (PanakoFingerprint fp : prints) {
                    key.clear().putLong(fp.hash()).flip();
                    value.clear().putInt(id).putInt(fp.t1).putInt(fp.f1).flip();
                    cursor.put(key, value);
                }
            }
            byte[] name = hash.getBytes(UTF_8);
            float duration = prints.get(prints.size()-1).t3 * Config.getInt(Key.PANAKO_TRANSF_TIME_RESOLUTION) / (float)rate;
            var info = ByteBuffer.allocateDirect(name.length+8);
            info.putFloat(duration).putInt(prints.size()).put(name).flip();
            key.clear().order(ByteOrder.BIG_ENDIAN).putLong(id).flip();
            db.resourceMap.put(tx, key, info);
            tx.commit();
        }
        ids.put(hash, id);
        nextId = id;
    }

    private List<Map<String,Object>> query(byte[] pcm, int seconds) throws IOException {
        int lead = seconds == 4 ? 32000 : 0;
        int size = 32000 * seconds + lead * 3;
        ByteBuffer b = ByteBuffer.allocate(44+size).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes(UTF_8)).putInt(size+36).put("WAVEfmt ".getBytes(UTF_8));
        b.putInt(16).putShort((short)1).putShort((short)1).putInt(16000).putInt(32000);
        b.putShort((short)2).putShort((short)16).put("data".getBytes(UTF_8)).putInt(size);
        b.position(44+lead);
        b.put(pcm, pcm.length-32000*seconds, 32000*seconds);
        List<Map<String,Object>> hits = new ArrayList<>();
        Path file = Files.createTempFile(temp, "window-", ".wav");
        try {
            Files.write(file, b.array());
            search.query(file.toString(), 5, excluded, new QueryResultHandler() {
                public void handleEmptyResult(QueryResult r) {}
                public void handleQueryResult(QueryResult r) {
                    hits.add(Map.of("hash", r.refPath, "seconds", seconds, "score", r.score,
                        "rate", r.timeFactor, "ref", r.refStart, "query", r.queryStart));
                }
            });
        } finally { Files.deleteIfExists(file); }
        return hits;
    }

    private Map<String,Object> handle(JsonObject msg) throws IOException {
        Map<String,Object> out = new HashMap<>();
        switch (msg.get("op").getAsString()) {
            case "list":
                out.put("keys", ids.keySet());
                break;
            case "exclude":
                excluded.clear();
                for (var h : msg.getAsJsonArray("keys")) {
                    Integer id = ids.get(h.getAsString());
                    if (id != null) excluded.add(id);
                }
                break;
            case "store":
                register(msg.get("file").getAsString(), msg.get("hash").getAsString());
                break;
            case "query":
                byte[] pcm = Base64.getDecoder().decode(msg.get("pcm").getAsString());
                if (pcm.length != 128000 && pcm.length != 256000) throw new IOException("PCM length");
                var hits = query(pcm, 4);
                if (pcm.length == 256000) hits.addAll(query(pcm, 8));
                out.put("hits", hits);
                break;
            default: throw new IOException("unknown operation");
        }
        out.put("used", (db.env.info().lastPageNumber+1) * db.env.stat().pageSize);
        return out;
    }

    public static void main(String[] args) throws Exception {
        Gson gson = new Gson();
        var in = new BufferedReader(new InputStreamReader(System.in, UTF_8));
        var out = new PrintWriter(new OutputStreamWriter(System.out, UTF_8), true);
        System.setOut(System.err);
        Worker w = new Worker(Path.of(args[0]), Path.of(args[1]));
        try {
            for (String line; (line = in.readLine()) != null;) {
                try { out.println(gson.toJson(w.handle(JsonParser.parseString(line).getAsJsonObject()))); }
                catch (Env.MapFullException e) { out.println("{\"full\":true}"); }
                catch (Exception e) { out.println(gson.toJson(Map.of("error", e.toString()))); }
            }
        } finally { w.db.close(); }
    }
}
