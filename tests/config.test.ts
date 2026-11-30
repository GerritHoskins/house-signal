import assert from 'node:assert/strict';
import test from 'node:test';
import config from '../app.config';

test('the iOS privacy manifest declares every kind of personal data the app sends, without tracking', () => {
  const declared = config.ios?.privacyManifests?.NSPrivacyCollectedDataTypes ?? [];
  // Email for sign-in, the account ID, the display name shown with reports, and the household's own records.
  assert.deepEqual(declared.map(entry => entry.NSPrivacyCollectedDataType).sort(), [
    'NSPrivacyCollectedDataTypeEmailAddress', 'NSPrivacyCollectedDataTypeName',
    'NSPrivacyCollectedDataTypeOtherUserContent', 'NSPrivacyCollectedDataTypeUserID',
  ]);
  for (const entry of declared) {
    assert.equal(entry.NSPrivacyCollectedDataTypeLinked, true);
    assert.equal(entry.NSPrivacyCollectedDataTypeTracking, false);
    assert.deepEqual(entry.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']);
  }
});
