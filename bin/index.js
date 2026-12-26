const _ = require('lodash');
const Mqtt = require('./lib/Mqtt');
const fs = require('fs');
const directories = require('./lib/directories');
const axios = require('axios');
const { readJson, writeJson } = require('./lib/fileHandler');
const Logger = require('./lib/Logger');

const configFile = `${directories.config}/messageCenter.json`;
const globalConfigFile = `${directories.homedir}/config/system/general.json`;
const globalPluginDbFile = `${directories.systemData}/plugindatabase.json`;

const getPluginLogLevel = () => {
  const pluginData = _.find(globalPluginDb.plugins, (entry) => entry.name === 'message_center');
  if (_.isUndefined(pluginData)) return 3;

  return pluginData.loglevel;
};

let config = require(configFile);
let globalConfig = require(globalConfigFile);
let globalPluginDb = require(globalPluginDbFile);
let lastMessage = null;
let messageId = null;
let logLevel = getPluginLogLevel();
const logLevelList = ['Emergency', 'Alert', 'Critical', 'Error', 'Warning', 'Notice', 'Informational', 'Debug'];

console.log(`Current LogLevel: ${logLevelList[logLevel]}`);

const getMiniserver = () => _.head(_.values(_.get(globalConfig, 'Miniserver', {})));

const MINISERVER_TIMEOUT = 10000;
const MAX_RETRY_WAIT = 300;
let miniserver = getMiniserver();
const logger = new Logger(logLevel);
const mqtt = new Mqtt(globalConfig, logger);

fs.watch(configFile, {}, () => {
  delete require.cache[require.resolve(configFile)];
  try {
    config = require(configFile);
    logger.debug('Config got changed - load new config');
  } catch {
    //
  }
});
fs.watch(globalPluginDbFile, {}, () => {
  delete require.cache[require.resolve(globalPluginDbFile)];
  try {
    globalPluginDb = require(globalPluginDbFile);
    logLevel = getPluginLogLevel();
    logger.loglevel = logLevel;
    logger.debug('Loaded changed plugindatabase');
  } catch {
    //
  }
});

const saveMessageIdToConfig = async (messageId) => {
  const currentMessageId = _.get(config, 'messageCenterId');
  if (currentMessageId != messageId) {
    config.messageCenterId = messageId;
    return writeJson(configFile, config);
  }
};

// The network, the Miniserver or the broker can be configured after this service was started.
const reloadGlobalConfig = async () => {
  try {
    globalConfig = await readJson(globalConfigFile);
    miniserver = getMiniserver();
    mqtt.setConfig(globalConfig);
  } catch (error) {
    logger.error(`cannot read general.json: ${error.message}`);
  }
};

// Throws if the Miniserver does not answer: "no answer" must not be mistaken for "no message".
const fetchStatus = async (messageId) => {
  const response = await axios.get(`http://${miniserver.Ipaddress}/jdev/sps/io/${messageId}/getEntries/2`, {
    timeout: MINISERVER_TIMEOUT,
    withCredentials: true,
    auth: {
      username: miniserver.Admin_raw,
      password: miniserver.Pass_raw
    }
  });

  const value = _.get(response, 'data.LL.value');
  if (!value) {
    throw new Error('unknown response format');
  }

  return JSON.parse(value).entries.find((entry) => entry.readAt === null);
};

const getMessageId = async () => {
  const response = await axios.get(`http://${miniserver.Ipaddress}/data/LoxAPP3.json`, {
    timeout: MINISERVER_TIMEOUT,
    withCredentials: true,
    auth: {
      username: miniserver.Admin_raw,
      password: miniserver.Pass_raw
    }
  });

  const messageCenterId = _.first(_.keys(response.data.messageCenter));
  if (_.isNil(messageCenterId)) {
    throw new Error('the Miniserver has no message center');
  }

  try {
    await saveMessageIdToConfig(messageCenterId);
  } catch {
    logger.error('cannot write message center id to config file');
  }

  return messageCenterId;
};

const getAndSendMessages = async () => {
  if (_.isNil(_.get(miniserver, 'Ipaddress')) || miniserver.Ipaddress === '') {
    throw new Error('no Miniserver configured');
  }
  if (_.isNil(messageId)) {
    messageId = await getMessageId();
  }
  const message = await fetchStatus(messageId);
  const newMessage = {
    entryUuid: _.get(message, 'entryUuid', ''),
    affectedName: _.get(message, 'affectedName', ''),
    title: _.get(message, 'title', ''),
    desc: _.get(message, 'desc', ''),
    severity: _.get(message, 'severity', 0),
    hasConfirmAction: _.find(_.get(message, 'actions', []), (action) => _.get(action, 'actionId', null) === 1005) !== undefined
  };

  if (!_.isEqual(newMessage, lastMessage)) {
    logger.info(`New system message on miniserver. sending to topic ${config.topic}:`);
    logger.info(JSON.stringify(newMessage, null, 2));

    await mqtt.send(config.topic, JSON.stringify(newMessage));
    lastMessage = newMessage;
  }
};

// The first retry comes after the normal interval, then the wait doubles up to 5 minutes.
const getWaitTime = (failures) => {
  const interval = Number(config.interval);
  if (failures < 2) return interval;

  return Math.min(interval * 2 ** (failures - 1), Math.max(interval, MAX_RETRY_WAIT));
};

const main = async () => {
  let failures = 0;
  for (;;) {
    try {
      await getAndSendMessages();
      failures = 0;
    } catch (error) {
      failures += 1;
      logger.error(`cannot forward system messages, next try in ${getWaitTime(failures)} seconds: ${error.message}`);
      await reloadGlobalConfig();
    }
    await new Promise((resolve) => setTimeout(resolve, getWaitTime(failures) * 1000));
  }
};

main();
