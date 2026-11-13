package dev.housesignal.exportcheck;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Test-only, dependency-free validation of a bounded, single-household export. */
final class ExportValidator {
    static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final Pattern UUID = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    static final class InvalidExport extends Exception {
        InvalidExport() { super("Export did not meet the fixture contract."); }
    }

    static void validate(byte[] bytes, String fixtureId, String fixtureName) throws InvalidExport {
        check(bytes.length > 0 && bytes.length <= MAX_BYTES);
        final String json;
        try {
            json = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException error) { throw new InvalidExport(); }
        Map<String, Object> root = object(new Parser(json).parse(), "format", "exportedAt", "data");
        check("house-signal-v1".equals(root.get("format")));
        timestamp(root.get("exportedAt"));
        Map<String, Object> data = object(root.get("data"), "household", "members", "cards", "activities", "cursor", "serverTime");
        Map<String, Object> household = object(data.get("household"), "id", "name", "ownerId", "revision");
        check(fixtureId.equals(household.get("id")) && fixtureName.equals(household.get("name")));
        uuid(household.get("id"), false); uuid(household.get("ownerId"), false);
        number(household.get("revision")); number(data.get("cursor")); timestamp(data.get("serverTime"));
        check(household.get("revision").equals(data.get("cursor")));
        List<?> members = array(data.get("members"));
        check(members.size() >= 1 && members.size() <= 2);
        Set<Object> memberIds = new HashSet<>();
        boolean ownerFound = false;
        for (Object entry : members) {
            Map<String, Object> member = object(entry, "id", "displayName", "role");
            uuid(member.get("id"), false); string(member.get("displayName"), false);
            oneOf(member.get("role"), "owner", "member"); check(memberIds.add(member.get("id")));
            if ("owner".equals(member.get("role"))) {
                check(!ownerFound && household.get("ownerId").equals(member.get("id")));
                ownerFound = true;
            }
        }
        check(ownerFound);
        Set<Object> cardIds = new HashSet<>();
        for (Object entry : array(data.get("cards"))) {
            Map<String, Object> card = object(entry, "id", "householdId", "name", "kind", "preset", "actionLabel", "freshnessHours", "revision", "cycleId", "phase");
            check(fixtureId.equals(card.get("householdId")) && cardIds.add(card.get("id")));
            uuid(card.get("id"), false); uuid(card.get("cycleId"), true);
            string(card.get("name"), false); string(card.get("actionLabel"), false);
            oneOf(card.get("kind"), "event", "last_done", "laundry");
            oneOf(card.get("preset"), "custom", "plants", "trash", "laundry");
            oneOf(card.get("phase"), "idle", "started", "finished", "removed");
            number(card.get("revision"));
            if (card.get("freshnessHours") != null) {
                Object hours = card.get("freshnessHours");
                check(hours instanceof Number && ((Number) hours).doubleValue() > 0);
            }
        }
        Set<Object> activityIds = new HashSet<>();
        for (Object entry : array(data.get("activities"))) {
            Map<String, Object> activity = object(entry, "id", "operationId", "householdId", "cardId", "cardName", "actorId", "actorName", "action", "actionLabel", "source", "eventAt", "acceptedAt", "revision", "cycleId", "targetId", "status", "reason");
            check(fixtureId.equals(activity.get("householdId")) && activityIds.add(activity.get("id")));
            check(cardIds.contains(activity.get("cardId")));
            for (String key : new String[] {"id", "operationId", "cardId"}) uuid(activity.get(key), false);
            for (String key : new String[] {"actorId", "cycleId", "targetId"}) uuid(activity.get(key), true);
            for (String key : new String[] {"cardName", "actorName", "actionLabel"}) string(activity.get(key), false);
            string(activity.get("reason"), true);
            oneOf(activity.get("action"), "done", "started", "finished", "removed", "corrected", "dismissed");
            oneOf(activity.get("status"), "accepted", "conflict");
            check("human".equals(activity.get("source")));
            timestamp(activity.get("eventAt")); timestamp(activity.get("acceptedAt")); number(activity.get("revision"));
        }
        // Exact key sets at every object reject credentials, invitations, receipts and outbox data.
        // A separate host-side oracle must still compare the accepted records to the backend.
    }

    private static void check(boolean condition) throws InvalidExport { if (!condition) throw new InvalidExport(); }
    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value, String... keys) throws InvalidExport {
        check(value instanceof Map);
        Map<String, Object> map = (Map<String, Object>) value;
        check(map.keySet().equals(new HashSet<>(Arrays.asList(keys)))); return map;
    }
    private static List<?> array(Object value) throws InvalidExport {
        check(value instanceof List && ((List<?>) value).size() <= 10000); return (List<?>) value;
    }
    private static void string(Object value, boolean nullable) throws InvalidExport {
        check((nullable && value == null) || value instanceof String);
    }
    private static void uuid(Object value, boolean nullable) throws InvalidExport {
        check((nullable && value == null) || (value instanceof String && UUID.matcher((String) value).matches()));
    }
    private static void number(Object value) throws InvalidExport { check(value instanceof Long && (Long) value >= 0); }
    private static void timestamp(Object value) throws InvalidExport {
        check(value instanceof String);
        try { java.time.OffsetDateTime.parse((String) value); }
        catch (java.time.format.DateTimeParseException error) { throw new InvalidExport(); }
    }
    private static void oneOf(Object value, String... choices) throws InvalidExport { check(Arrays.asList(choices).contains(value)); }

    /** Strict JSON, including duplicate-key rejection, before any native file write. */
    private static final class Parser {
        private final String text;
        private int index;
        Parser(String text) { this.text = text; }
        Object parse() throws InvalidExport { Object result = value(0); whitespace(); check(index == text.length()); return result; }
        private Object value(int depth) throws InvalidExport {
            check(depth <= 24); whitespace(); check(index < text.length());
            char token = text.charAt(index);
            if (token == '"') return quoted();
            if (token == '{') {
                index++; Map<String, Object> map = new LinkedHashMap<>(); whitespace();
                if (consume('}')) return map;
                do {
                    whitespace(); String key = quoted(); check(!map.containsKey(key)); whitespace(); check(consume(':'));
                    map.put(key, value(depth + 1)); whitespace(); if (consume('}')) return map;
                } while (consume(','));
                throw new InvalidExport();
            }
            if (token == '[') {
                index++; List<Object> list = new ArrayList<>(); whitespace(); if (consume(']')) return list;
                do {
                    check(list.size() < 10000); list.add(value(depth + 1)); whitespace(); if (consume(']')) return list;
                } while (consume(','));
                throw new InvalidExport();
            }
            for (String literal : new String[] {"true", "false", "null"}) {
                if (text.startsWith(literal, index)) { index += literal.length(); return literal.equals("null") ? null : Boolean.valueOf(literal); }
            }
            int start = index; consume('-');
            if (!consume('0')) { check(index < text.length() && text.charAt(index) >= '1' && text.charAt(index) <= '9'); digits(); }
            boolean integral = true;
            if (consume('.')) { integral = false; int first = index; digits(); check(index > first); }
            if (consume('e') || consume('E')) { integral = false; if (!consume('+')) consume('-'); int first = index; digits(); check(index > first); }
            try {
                String raw = text.substring(start, index);
                if (integral) return Long.valueOf(raw);
                Double number = Double.valueOf(raw); check(!number.isInfinite() && !number.isNaN()); return number;
            } catch (NumberFormatException error) { throw new InvalidExport(); }
        }
        private String quoted() throws InvalidExport {
            check(consume('"')); StringBuilder out = new StringBuilder();
            while (index < text.length()) {
                char next = text.charAt(index++);
                if (next == '"') {
                    for (int i = 0; i < out.length(); i++) {
                        char unit = out.charAt(i);
                        if (Character.isHighSurrogate(unit)) check(++i < out.length() && Character.isLowSurrogate(out.charAt(i)));
                        else check(!Character.isLowSurrogate(unit));
                    }
                    return out.toString();
                }
                check(next >= 0x20);
                if (next != '\\') { out.append(next); continue; }
                check(index < text.length()); char escape = text.charAt(index++);
                switch (escape) {
                    case '"': case '\\': case '/': out.append(escape); break;
                    case 'b': out.append('\b'); break; case 'f': out.append('\f'); break;
                    case 'n': out.append('\n'); break; case 'r': out.append('\r'); break; case 't': out.append('\t'); break;
                    case 'u':
                        check(index + 4 <= text.length()); int unit = 0;
                        for (int i = 0; i < 4; i++) { int digit = Character.digit(text.charAt(index++), 16); check(digit >= 0); unit = unit * 16 + digit; }
                        out.append((char) unit); break;
                    default: throw new InvalidExport();
                }
            }
            throw new InvalidExport();
        }
        private void digits() { while (index < text.length() && text.charAt(index) >= '0' && text.charAt(index) <= '9') index++; }
        private boolean consume(char value) { if (index < text.length() && text.charAt(index) == value) { index++; return true; } return false; }
        private void whitespace() { while (index < text.length() && " \t\r\n".indexOf(text.charAt(index)) >= 0) index++; }
    }
}
