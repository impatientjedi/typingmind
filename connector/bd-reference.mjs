// Supplement to the pinned hosted-MCP catalog. The checked-in reference
// manifest maps documented REST routes, not arbitrary URLs or runtime schemas.
// Source URLs and exclusions are retained alongside each resource.
import models from './bd-reference-models.json' with {type:'json'};
const string={type:'string'}, integer={type:'integer'}, id={type:'integer',minimum:1};
const name=value=>value.split('_').map(x=>x[0].toUpperCase()+x.slice(1)).join('');
const suffix=(method,path)=>method+' '+path;
const scalarOrArray={anyOf:[string,{type:'array',items:string}]};
const filters={property:scalarOrArray,property_value:scalarOrArray,property_logic:scalarOrArray,property_operator:scalarOrArray};
const list={...filters,limit:{type:'integer',minimum:1,maximum:100},page:string,order_column:string,order_type:{type:'string',enum:['ASC','DESC']},group_by:string};
const secret=/password|passwd|token|api[_-]?key|secret|private[_-]?key|card[_-]?(info|number|cvc|cvv)|authorization|session[_-]?id/i;
const fieldType=t=>/^(integer|int|tinyint|bigint|smallint)/i.test(t)?integer:/^(decimal|float|double|number)/i.test(t)?{type:'number'}:string;
const changeName={type:'string',maxLength:64};
const expect={anyOf:[string,{type:'null'}]};
const change={type:'object',properties:{name:changeName,value:string,expect},required:['name','value','expect']};
const remove={type:'object',properties:{name:changeName,expect},required:['name','expect']};
const changes={type:'object',properties:{set:{type:'array',items:change},delete:{type:'array',items:remove},refresh:{type:'boolean'}},required:[]};
const leaf={type:'object',properties:{name:string},required:['name']};
const sub={type:'object',properties:{name:string,sub_sub_categories:{type:'array',items:leaf}},required:['name']};
const top={type:'object',properties:{name:string,subcategories:{type:'array',items:sub}},required:['name']};
const special={
 'GET /api/v2/website_design_settings/context':{id:'getDesignSettingsContext',params:{names:{type:'string',maxLength:14000}},required:[]},
 'POST /api/v2/website_design_settings/apply':{id:'applyDesignSettings',params:{changes},required:['changes']},
 'POST /api/v2/list_professions/import':{id:'importCategoryTree',params:{tree:{type:'array',items:top}},required:['tree']},
 'GET /api/v2/list_professions/tree':{id:'getCategoryTree',params:{include:{type:'string',enum:['member_counts']}},required:[]},
 'GET /api/v2/list_professions/tree/{profession_id}':{id:'getTopCategoryTree',params:{profession_id:id,include:{type:'string',enum:['member_counts']}},required:['profession_id']},
 'GET /api/v2/list_services/tree/{service_id}':{id:'getSubCategoryTree',params:{service_id:id,include:{type:'string',enum:['member_counts']}},required:['service_id']},
 'GET /api/v2/user/categories/{user_id}':{id:'getMemberCategoryTree',params:{user_id:id},required:['user_id']},
 'DELETE /api/v2/list_professions/delete/{profession_id}':{id:'deleteTopCategoryTree',params:{profession_id:id},required:['profession_id']},
 'DELETE /api/v2/list_services/delete/{service_id}':{id:'deleteSubCategoryTree',params:{service_id:id},required:['service_id']},
 'POST /api/v2/data_posts/search':{id:'searchSingleImagePosts',params:{q:string,category:string,data_id:id,user_id:id,page:integer,limit:list.limit},required:[]},
 'POST /api/v2/users_portfolio_groups/search':{id:'searchMultiImagePosts',params:{q:string,data_id:id},required:[]},
 'POST /api/v2/users_reviews/search':{id:'searchReviews',params:{user_id:id,review_status:integer},required:[]},
 'GET /api/v2/bd_history/load':{id:'getSupportedRevisionTypes',params:{},required:[]},
};
const friendly={website_design_settings:'DesignSetting',website_settings:'WebsiteSetting',data_widgets_rel:'WidgetPlacement',website_labels:'WebsiteLabel',website_labels_translation:'LabelTranslation',list_seo_template:'SeoTemplate',image_settings:'ImageSetting',category_group:'CategoryGroup'};
export function referenceOperations(baseline){
 const keys=new Set(baseline.map(o=>suffix(o.method,o.path))), ids=new Set(baseline.map(o=>o.id)), result=[];
 for(const [model,m] of Object.entries(models)){
  const routes=m.routes.filter(r=>r.length===2);
  if(!routes.length)continue;
  if(routes.some(([method,path])=>method==='GET'&&/\/get(?:\/|$)/.test(path))&&model!=='site_info'){
   routes.push(['GET','/api/v2/'+model+'/fields'],['GET','/api/v2/'+model+'/count']);
  }
  for(const [method,path] of routes){
   const key=suffix(method,path);if(keys.has(key))continue;
   const action=path.split('/')[4],pathField=path.match(/\{([^}]+)\}/)?.[1];
   let spec=special[key];
   if(!spec){
    const stem=friendly[model]||name(model);
    let params={},required=[],opId;
    if(action==='get'&&pathField){params={[pathField]:id};required=[pathField];opId='get'+stem;}
    else if(action==='get'){params={...list};opId='list'+stem+'s';}
    else if(action==='count'){params={...filters,group_by:string};opId='count'+stem+'s';}
    else if(action==='fields'){params=['data_posts','users_portfolio_groups'].includes(model)?{form_name:string}:{};opId='get'+stem+'Fields';}
    else if(['create','update','delete'].includes(action)&&m.key){
     if(action!=='create'){params[m.key]=id;required.push(m.key);}
     if(action!=='delete'){
      for(const [field,type,needed] of m.fields){
       if(secret.test(field)||field===m.key||field==='website_id'||field==='login_session_id')continue;
       params[field]=fieldType(type);if(action==='create'&&needed)required.push(field);
      }
      // Do not advertise a create operation whose required fields cannot be accepted.
      if(action==='create'&&m.fields.some(([f,,needed])=>needed&&!Object.hasOwn(params,f)))continue;
     }
     if(action==='update')params._clear_fields={type:'array',items:{type:'string',enum:Object.keys(params).filter(k=>k!==m.key)}};
     opId=action+stem;
    }else continue;
    if(Object.hasOwn(params,'property')&&['website_design_settings','website_settings'].includes(model)){
     const field=model==='website_design_settings'?'setting_name':'field';
     params.property={...params.property,description:'Filter on setting metadata only. For exact setting name lookup use property: "'+field+'", property_value: the verified setting name, property_logic: "eq". Do not use property: "name" or filter on setting values.'};
    }
    spec={id:opId,params,required};
   }
   if(ids.has(spec.id))spec={...spec,id:spec.id+'Rest'};
   if(ids.has(spec.id))throw Error('Duplicate documented operation '+spec.id);
   const positions=Object.fromEntries(Object.keys(spec.params).map(k=>[k,k===pathField?'path':method==='GET'?'query':'body']));
   result.push({...spec,method,path,positions,summary:method+' '+model+'/'+action+' (BD REST reference)',source:m.source});
   keys.add(key);ids.add(spec.id);
  }
 }
 return result;
}
export const bdReferenceModels=models;
