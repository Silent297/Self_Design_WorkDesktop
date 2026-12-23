const original = {
  homework: ['日常任务', '#e8a15c'], project: ['长期任务', '#b79ce6'],
  leisure: ['休闲娱乐', '#93ce8f'], review: ['总结规划', '#93b8ea'], errand: ['临时琐事', '#e6a3b1'],
};
const presets = {
  ...original, study: ['课程学习', '#3f83cf'], research: ['科研实验', '#7765c4'],
  reading: ['阅读写作', '#b87936'], exam: ['考试复习', '#d05265'], meeting: ['会议协作', '#108c94'],
  exercise: ['运动健康', '#419754'], life: ['生活采购', '#d17543'], social: ['社交活动', '#c5609a'],
};

function describe(key) {
  if (typeof key !== 'string') return null;
  if (Object.hasOwn(presets, key)) {
    const [name, color] = presets[key];
    return { name, color };
  }
  const match = /^custom:(#[0-9a-f]{6}):([^\x00-\x1f\x7f\u2028\u2029]{1,20})$/i.exec(key);
  if (!match || match[2].trim() !== match[2]) return null;
  return { name: match[2], color: match[1] };
}

module.exports = { original, presets, describe };
