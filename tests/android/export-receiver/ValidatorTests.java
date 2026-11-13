package dev.housesignal.exportcheck;

import java.nio.charset.StandardCharsets;

/** Host-JVM checks use synthetic data and the same validator shipped in the test receiver. */
public final class ValidatorTests {
    private static final String ID = "11111111-1111-4111-8111-111111111111";
    private static final String OTHER = "22222222-2222-4222-8222-222222222222";
    private static final String FIXTURE = "HouseSignal synthetic validator test";
    private static int checks;
    private static final String VALID = "{\"format\":\"house-signal-v1\",\"exportedAt\":\"2026-01-01T10:00:00Z\",\"data\":{"
        + "\"household\":{\"id\":\"" + ID + "\",\"name\":\"" + FIXTURE + "\",\"ownerId\":\"" + ID + "\",\"revision\":2},"
        + "\"members\":[{\"id\":\"" + ID + "\",\"displayName\":\"Synthetic Owner\",\"role\":\"owner\"}],"
        + "\"cards\":[{\"id\":\"" + ID + "\",\"householdId\":\"" + ID + "\",\"name\":\"Plant 🌱\",\"kind\":\"last_done\",\"preset\":\"plants\",\"actionLabel\":\"Watered\",\"freshnessHours\":1.5,\"revision\":1,\"cycleId\":null,\"phase\":\"idle\"}],"
        + "\"activities\":[{\"id\":\"" + ID + "\",\"operationId\":\"" + ID + "\",\"householdId\":\"" + ID + "\",\"cardId\":\"" + ID + "\",\"cardName\":\"Plant\",\"actorId\":null,\"actorName\":\"Former member\",\"action\":\"done\",\"actionLabel\":\"Watered\",\"source\":\"human\",\"eventAt\":\"2026-01-01T10:00:00+01:00\",\"acceptedAt\":\"2026-01-01T10:00:00Z\",\"revision\":2,\"cycleId\":null,\"targetId\":null,\"status\":\"accepted\",\"reason\":null}],"
        + "\"cursor\":2,\"serverTime\":\"2026-01-01T10:00:00Z\"}}";

    public static void main(String[] args) throws Exception {
        accept(VALID);
        accept(VALID.replace("Plant 🌱", "Plant \\ud83c\\udf31"));
        reject(VALID.replace(FIXTURE, "Other household"));
        reject(VALID.replace("\"householdId\":\"" + ID, "\"householdId\":\"" + OTHER));
        reject(VALID.replace("\"id\":\"" + ID, "\"id\":\"" + OTHER));
        reject(VALID.replace("\"format\":", "\"access_token\":\"synthetic\",\"format\":"));
        reject(VALID.replace("\"cursor\":2", "\"credentials\":false,\"cursor\":2"));
        reject(VALID.replace("\"displayName\":", "\"email\":\"synthetic@example.invalid\",\"displayName\":"));
        reject(VALID.replace("\"cursor\":2", "\"outbox\":[],\"cursor\":2"));
        reject(VALID.replace("\"cursor\":2", "\"cursor\":2,\"cursor\":2"));
        reject(VALID.replace("\"cursor\":2", "\"c\\u0075rsor\":2,\"cursor\":2"));
        reject(VALID + "{}"); reject(VALID + " true");
        reject(VALID.replace("\"cursor\":2", "\"cursor\":02"));
        reject(VALID.replace("\"cursor\":2", "\"cursor\":2.0"));
        reject(VALID.replace("\"cursor\":2", "\"cursor\":3"));
        reject(VALID.replace("\"cursor\":2", "\"cursor\":NaN"));
        reject(VALID.replace("\"cursor\":2", "'cursor':2"));
        reject(VALID.replace("Plant 🌱", "Plant \\ud800"));
        reject(VALID.replace("\"source\":\"human\"", "\"source\":\"device\""));
        reject(VALID.replace("\"status\":\"accepted\"", "\"status\":\"pending\""));
        reject(VALID.replace("2026-01-01T10:00:00Z", "not-a-time"));
        reject(VALID.replace("\"role\":\"owner\"", "\"role\":\"member\""));
        rejectBytes(new byte[] {(byte) 0xc3, (byte) 0x28});
        rejectBytes(new byte[ExportValidator.MAX_BYTES + 1]);
        rejectBytes(new byte[0]);
        String deep = "0"; for (int i = 0; i < 26; i++) deep = "[" + deep + "]"; reject(deep);
        System.out.println("PASS: " + checks + " export validator checks");
    }
    private static void accept(String input) throws Exception {
        ExportValidator.validate(input.getBytes(StandardCharsets.UTF_8), ID, FIXTURE); checks++;
    }
    private static void reject(String input) throws Exception { rejectBytes(input.getBytes(StandardCharsets.UTF_8)); }
    private static void rejectBytes(byte[] input) throws Exception {
        try { ExportValidator.validate(input, ID, FIXTURE); }
        catch (ExportValidator.InvalidExport expected) { checks++; return; }
        throw new AssertionError("Invalid fixture accepted");
    }
}
