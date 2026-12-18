// Only public option fields, no account data. Counts emulate the 2026-12-18 catalogue.
export function agentConfig() {
  const imageKeys = ["high_aes_general_v55","high_aes_general_v50p_large","high_aes_general_v50","high_aes_general_v43",
    "high_aes_general_v40l","high_aes_general_v30l_art_fangzhou:general_v3.0_18b","high_aes_general_v30l:general_v3.0_18b",
    "high_aes_general_v50_flash","jm_image_model_gg_bp_3",...Array.from({length:9},(_,i)=>"extra_image_"+i)];
  const sizes = (width,height) => ({image_ratio_sizes:[{ratio_type:3,width,height}]});
  const images = imageKeys.map(key=>({model_req_key:key,model_name:key,default_resolution_type:"2k",
    resolution_map:{"2k":sizes(2560,1440)}}));
  Object.assign(images[0],{default_resolution_type:"1.5k",resolution_map:{"1.5k":sizes(1920,1080),"2k":sizes(2560,1440)}});
  Object.assign(images[8],{default_resolution_type:"8k",resolution_map:{"8k":sizes(7680,4320),"3k":sizes(3984,2241)}});
  const videoKeys = ["dreamina_seedance_45_pro","dreamina_seedance_45_flash","dreamina_seedance_45_pro_draft",
    "dreamina_seedance_40_mini","dreamina_seedance_40_vision","dreamina_seedance_40_pro_vision",
    "dreamina_vidu_q4","dreamina_pixverse_7","dreamina_happywan",...Array.from({length:8},(_,i)=>"extra_video_"+i),
    "first_frame_only","prompt_only","preview"];
  const strings = (key,string_value) => ({key,enum_val:{string_value,default_val_idx:0}});
  const ints = (key,int_value) => ({key,enum_val:{int_value,default_val_idx:0}});
  const videos = videoKeys.map((key,i)=>({model_req_key:key,model_name:key,options:[
    strings("input_media_type",i<16 ? ["unified_edit","prompt"] : ["prompt","first_frame"]),
    ...(i===16 ? [{key:"unified_edit",unified_edit_config:{}}] : []),
    strings("resolution",i===6 ? ["720P","2K"] : ["720p","1080p","4K"]),
    strings("video_aspect_ratio",["16:9","4:3"]),ints("fps",[24]),
    i===6 ? ints("frames",[96,192,288]) : {key:"frames_slide_bar",slide_bar_val:{min:96,max:i===7?1440:i===8?1080:i<3?720:360,step:24}}
  ]}));
  return {ret:"0",data:{image_data:{model_list:images},video_data:{model_list:videos}}};
}
