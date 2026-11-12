// Two manual intents: keep the parent when scheduling is rejected. Stable IDs
// and keys let a lost parent receipt be retried without creating another todo.
async function createSelectedTodo({api,read,binding,patch,schedule,parentId,scheduleId,parentKey,scheduleKey}) {
  const parent=await api('mutate',{semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:parentKey,
    changes:[{entityType:'todo',entityId:parentId,op:'create',after:patch}]});
  try {
    await api('mutate',{semesterId:binding.semester.id,expectedRevision:parent.revision,idempotencyKey:scheduleKey,
      changes:[{entityType:'schedule',entityId:scheduleId,op:'create',after:{...schedule,todoId:parentId,important:patch.important}}]});
    return {scheduled:true};
  }catch(error){
    // A transport error can follow a committed write. Confirm the exact stable
    // ID before offering a new scheduling action; never create the parent again.
    try {const state=await read();return {scheduled:state.schedules.some(s=>s.id===scheduleId),error,uncertain:false};}
    catch{return {scheduled:false,error,uncertain:true};}
  }
}
module.exports={createSelectedTodo};
