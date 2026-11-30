module.exports = ({config}) => {
  const android = {...config.android}
  const extra = {...config.extra}

  if(process.env.GOOGLE_SERVICES_JSON) android.googleServicesFile = process.env.GOOGLE_SERVICES_JSON
  if(process.env.GOOGLE_MAPS_ANDROID_KEY) android.config = {...android.config, googleMaps: {apiKey: process.env.GOOGLE_MAPS_ANDROID_KEY}}
  if(process.env.EAS_PROJECT_ID) extra.eas = {...extra.eas, projectId: process.env.EAS_PROJECT_ID}

  return {...config, android, extra}
}
