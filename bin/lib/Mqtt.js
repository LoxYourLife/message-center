const mqtt = require('async-mqtt');
const _ = require('lodash');

module.exports = class Mqtt {
  constructor(globalConfig, logger) {
    this.setConfig(globalConfig);
    this.logger = logger;
  }

  setConfig(globalConfig) {
    this.config = _.get(globalConfig, 'Mqtt', null);
  }

  async connect() {
    if (!this.config || !this.config.Brokerhost || !this.config.Brokerport || !this.config.Brokeruser || !this.config.Brokerpass) {
      throw new Error('Cant connect to MQTT. Configuration is missing');
    }
    const connectUrl = `mqtt://${this.config.Brokerhost}:${this.config.Brokerport}`;
    this.logger.debug(`connecting to MQTT using ${connectUrl}`);

    this.client = await mqtt.connectAsync(
      connectUrl,
      {
        username: this.config.Brokeruser,
        password: this.config.Brokerpass,
        clientId: 'MessageCenter',
        keepalive: 300,
        reconnectPeriod: 0,
        queueQoSZero: false
      },
      false
    );
    this.logger.debug('connected to mqtt');

    this.client.on('close', () => {
      this.logger.debug('disconnected from mqtt');
    });
    this.client.on('error', (error) => {
      this.logger.error(`MQTT: ${error.message}`);
    });
  }

  async disconnect() {
    if (!this.client) return;
    await this.client.end();
  }

  // Throws if the message could not be sent, so that the caller can try again.
  async send(topic, message) {
    if (!this.client || !this.client.connected) {
      try {
        await this.connect();
      } catch (error) {
        // async-mqtt rejects with a plain string if the connection gets closed
        throw new Error(`no connection to MQTT: ${error.message || error}`);
      }
    }
    await this.client.publish(topic, message, { retain: true });
  }
};
