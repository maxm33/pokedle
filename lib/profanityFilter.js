const { checkProfanity } = require("glin-profanity");
const {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} = require("obscenity");

const obscenityMatcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

function containsUsernameProfanity(username) {
  return (
    checkProfanity(username, { detectLeetspeak: true }).containsProfanity ||
    obscenityMatcher.hasMatch(username)
  );
}

module.exports = { containsUsernameProfanity };
