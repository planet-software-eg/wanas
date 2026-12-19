const s = "select owner, left(settings::text, 60) as s from preferences order by owner limit 20;";
const models = window.monaco && monaco.editor.getModels ? monaco.editor.getModels() : [];
if (!models.length) return 'no-monaco';
models[0].setValue(s);
return 'set';